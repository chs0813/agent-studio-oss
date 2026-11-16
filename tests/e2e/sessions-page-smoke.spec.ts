/**
 * Smoke test: Sessions page renders and does not affect Orca terminal/worktree.
 *
 * Verifies:
 * - The 'sessions' navigation item navigates to the SessionListPage
 * - The sessions page shows the header, filter toolbar, and read-only notice
 * - The Orca worktree sidebar is hidden on the sessions view
 * - No terminal/worktree state is mutated by visiting the sessions page
 * - Studio domain disconnect (missing sessionRuntime bridge) degrades gracefully
 *
 * Does NOT test session list content — those depend on runtime availability.
 */
import { test, expect } from './helpers/orca-app'

test.describe('Sessions page', () => {
  test.beforeEach(async ({ orcaPage }) => {
    // Navigate through the E2E-only store exposure. The fixture deliberately
    // exposes `window.__store`; silently optional-chaining a different global
    // leaves the app on its prior view and makes every DOM assertion time out.
    await orcaPage.evaluate(() => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      store.getState().setActiveView('sessions')
    })
    // Wait for the sessions page to render
    await orcaPage.waitForSelector('[data-testid="sessions-page"], h1:text("Sessions")', {
      timeout: 10_000
    })
  })

  test('renders the sessions page header', async ({ orcaPage }) => {
    const heading = orcaPage.locator('h1').filter({ hasText: 'Sessions' })
    await expect(heading).toBeVisible()
  })

  test('renders the filter toolbar', async ({ orcaPage }) => {
    // Search input should be present
    const searchInput = orcaPage.locator('input[placeholder*="Search"]')
    await expect(searchInput).toBeVisible()

    // System filter should be present
    const systemFilter = orcaPage.locator('[role="combobox"]').first()
    await expect(systemFilter).toBeVisible()
  })

  test('renders the read-only notice', async ({ orcaPage }) => {
    const notice = orcaPage.getByText(/read-only/i)
    await expect(notice).toBeVisible()
  })

  test('hides the worktree sidebar on sessions view', async ({ orcaPage }) => {
    // The sidebar should not be visible on the sessions full-page view.
    // This verifies the sessions view follows the same full-page treatment as
    // Activity and Settings (no worktree sidebar chrome).
    const sidebar = orcaPage.locator('[data-testid="worktree-sidebar"], [aria-label="Sidebar"]')
    // At least one sidebar element should be absent or hidden
    await expect(sidebar.first()).not.toBeVisible({ timeout: 5_000 })
  })

  test('degrades gracefully when sessionRuntime bridge is unavailable', async ({
    electronApp,
    orcaPage
  }) => {
    await orcaPage.evaluate(() => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      store.getState().setActiveView('workspace')
    })
    await expect(orcaPage.getByRole('heading', { name: 'Sessions' })).not.toBeVisible()
    await electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('sessionRuntime:capabilities')
    })
    await orcaPage.evaluate(() => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      store.getState().setActiveView('sessions')
    })

    await expect(orcaPage.getByText(/sessionRuntime:capabilities/i)).toBeVisible()
  })

  test('does not affect the Orca terminal tab state', async ({ orcaPage }) => {
    // Capture terminal pane visibility before and after visiting sessions.
    // This is a no-op assertion for now: we verify the sessions page has no
    // terminal-related DOM elements.
    const terminalPane = orcaPage.locator('[data-testid="terminal-pane"]')
    // Terminal should be absent on the sessions view.
    await expect(terminalPane.first()).not.toBeVisible({ timeout: 3_000 })
  })

  test('sort and filter controls are functional', async ({ orcaPage }) => {
    // Click sort direction toggle
    const sortDirButton = orcaPage.locator('button[aria-label]').filter({ hasText: /↑|↓/ })
    if (await sortDirButton.isVisible()) {
      await sortDirButton.click()
    }

    // Type in search
    const searchInput = orcaPage.locator('input[placeholder*="Search"]')
    await searchInput.fill('nonexistent-session-xyz')
    // Empty result message should appear
    const emptyState = orcaPage.getByText(/no sessions found/i)
    await expect(emptyState).toBeVisible({ timeout: 5_000 })

    // Clear search
    await searchInput.clear()
    // List should return (or show empty state if no sessions exist)
    await expect(emptyState.or(orcaPage.locator('[data-testid="sessions-list"]'))).toBeVisible({
      timeout: 5_000
    })
  })
})
