import { readFileSync } from 'node:fs'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import type { StudioOpsDashboardSnapshot } from '../../../src/shared/studio-ops-dashboard'
import { expect } from './orca-app'

declare global {
  var studioDashboardReadonlyRestore: (() => void) | undefined
}

/** Last phase of the isolated app test: render an explicit offline export, never open production data. */
export async function captureReadonlyDashboard({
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
  const snapshot: StudioOpsDashboardSnapshot = JSON.parse(readFileSync(path, 'utf8'))
  if (!snapshot.unavailable.includes('live_hooks')) {
    throw new Error('readonly_snapshot_requires_live_evidence_notice')
  }
  await electronApp.evaluate(({ ipcMain, BrowserWindow }, snapshot) => {
    const win = BrowserWindow.getAllWindows()[0]
    const url = win.webContents.getURL()
    const send = win.webContents.send.bind(win.webContents)
    win.webContents.send = (channel, ...args) => {
      if (channel !== 'studioDashboard:changed') {
        send(channel, ...args)
      }
    }
    globalThis.studioDashboardReadonlyRestore = () => {
      win.webContents.send = send
    }
    ipcMain.removeHandler('studioDashboard:getSnapshot')
    ipcMain.handle('studioDashboard:getSnapshot', (event) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        event.sender.getURL() !== url
      ) {
        throw new Error('ipc_untrusted_renderer')
      }
      return snapshot
    })
  }, snapshot)
  try {
    await page.locator('[data-project-extension="studio-dashboard"]').click()
    const dashboard = page.locator('[data-studio-dashboard]')
    await expect(dashboard.locator('[data-dashboard-ticket]')).toHaveCount(
      snapshot.tickets.filter(({ ticket }) => ticket.status !== 'accepted').length
    )
    await expect(dashboard.getByRole('status')).toBeVisible()
    await capture('dashboard-real-readonly-overview')
    for (const [department, name] of [
      ['开发部', 'development'],
      ['商业开发部', 'business'],
      ['文档部', 'documentation']
    ]) {
      await dashboard.getByRole('combobox', { name: 'Department', exact: true }).click()
      await page.getByRole('option', { name: department, exact: true }).click()
      await expect(dashboard.locator('[data-dashboard-ticket]')).toHaveCount(
        snapshot.tickets.filter(
          ({ ticket }) => ticket.department === department && ticket.status !== 'accepted'
        ).length
      )
      await dashboard
        .getByRole('heading', { name: new RegExp(`^${department} ·`) })
        .first()
        .scrollIntoViewIfNeeded()
      await capture(`dashboard-real-${name}-tickets`)
    }
    const hire = snapshot.pending.items.find((item) => {
      const target = item.target
      return (
        target.kind === 'ticket' &&
        snapshot.tickets.some(
          ({ ticket }) => ticket.ticketId === target.ticketId && ticket.kind === 'hire'
        )
      )
    })
    if (hire) {
      await dashboard
        .locator('[data-pending-action]')
        .filter({ hasText: hire.summary })
        .first()
        .scrollIntoViewIfNeeded()
      await capture('dashboard-real-hire-pending')
    }
  } finally {
    await electronApp.evaluate(() => {
      globalThis.studioDashboardReadonlyRestore?.()
      delete globalThis.studioDashboardReadonlyRestore
    })
  }
}
