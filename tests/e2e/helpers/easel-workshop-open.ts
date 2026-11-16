import type { Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'

export async function openEaselWorkshop(page: Page, repoPath: string): Promise<string> {
  await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady === true)
  const repoId = await page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error(result.error)
    }
    return result.repo.id
  }, repoPath)
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const state = window.__store?.getState()
        if (!state) {
          return false
        }
        await state.fetchRepos()
        await window.__store?.getState().updateRepo(id, { externalWorktreeVisibility: 'show' })
        await window.__store?.getState().fetchWorktrees(id)
        return (window.__store?.getState().worktreesByRepo[id]?.length ?? 0) > 0
      }, repoId)
    )
    .toBe(true)
  const workspace = await page.evaluate(async (id) => {
    const state = window.__store?.getState()
    const worktree = state?.worktreesByRepo[id]?.[0]
    if (!state || !worktree) {
      throw new Error('Isolated workspace unavailable')
    }
    state.setActiveWorktree(worktree.id)
    await window.api.session.patch({ activeWorktreeId: worktree.id })
    const settings = await window.api.settings.set({ uiLanguage: 'en', pluginSystemEnabled: true })
    window.__store?.setState({ settings })
    return worktree.path
  }, repoId)
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.api.plugins.list()).find(
            (entry) => entry.pluginKey === 'agent-studio.easel'
          )?.status
      )
    )
    .toMatch(/^(pending|idle)$/)
  await page.evaluate(async () => {
    const plugin = (await window.api.plugins.list()).find(
      (entry) => entry.pluginKey === 'agent-studio.easel'
    )
    if (!plugin?.consentFingerprint) {
      throw new Error('Bundled Easel unavailable')
    }
    if (plugin.status === 'pending') {
      await window.api.plugins.consent({
        pluginKey: plugin.pluginKey,
        reviewedFingerprint: plugin.consentFingerprint,
        decision: 'approve'
      })
    }
    window.__store?.getState().openProjectExtension('super-factory')
  })
  await expect(page.locator('iframe[title="Easel"]')).toHaveCount(0)
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  await expect
    .poll(() =>
      page
        .frameLocator('iframe[title="Easel"]')
        .locator('body')
        .evaluate(() => document.readyState)
    )
    .toBe('complete')
  return workspace
}
