import { readFileSync } from 'node:fs'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import type { ClaudeUsageRange } from '../../../src/shared/claude-usage-types'
import type { StudioUsageSnapshot } from '../../../src/shared/studio-usage'
import { expect } from './orca-app'

/** Render the original scanner's read-only export in the isolated test app. */
export async function captureReadonlyUsage({
  page,
  electronApp,
  path,
  capture
}: {
  page: Page
  electronApp: ElectronApplication
  path: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  const snapshots: Record<ClaudeUsageRange, StudioUsageSnapshot> = JSON.parse(
    readFileSync(path, 'utf8')
  )
  await electronApp.evaluate(({ ipcMain, BrowserWindow }, snapshots) => {
    const win = BrowserWindow.getAllWindows()[0]
    const url = win.webContents.getURL()
    ipcMain.removeHandler('studioDashboard:getUsage')
    ipcMain.handle('studioDashboard:getUsage', (event, range: unknown) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        event.sender.getURL() !== url
      ) {
        throw new Error('ipc_untrusted_renderer')
      }
      if (range !== '7d' && range !== '30d' && range !== '90d' && range !== 'all') {
        throw new Error('invalid_usage_range')
      }
      return snapshots[range]
    })
  }, snapshots)
  await page.locator('[data-project-extension="studio-dashboard"]').click()
  const panel = page.locator('[data-studio-usage]')
  await panel.getByRole('button', { name: 'Refresh local records', exact: true }).click()
  await expect(panel.locator('tbody tr')).toHaveCount(snapshots['7d'].rows.length)
  await expect(panel).toContainText('this is not remaining subscription quota')
  const first = snapshots['7d'].rows[0]
  if (!first) {
    throw new Error('readonly_usage_requires_actual_responses')
  }
  await expect(panel.locator('tbody tr').first()).toContainText(first.agentName)
  await expect(panel.locator('tbody tr').first()).toContainText(first.model ?? 'Model not reported')
  await panel.scrollIntoViewIfNeeded()
  await capture('usage-real-readonly')
  await panel.getByRole('combobox', { name: 'Statistics range', exact: true }).click()
  await page.getByRole('option', { name: '30d', exact: true }).click()
  await expect(panel.locator('tbody tr')).toHaveCount(snapshots['30d'].rows.length)
}
