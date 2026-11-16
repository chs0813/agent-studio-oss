import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, ElectronApplication } from '@stablyai/playwright-test'
import { expect } from './orca-app'

export async function verifyStudioRuntimeEvents(input: {
  page: Page
  electronApp: ElectronApplication
  roomId: string
  userData: string
  capture: (name: string) => Promise<void>
}) {
  const { page, electronApp, roomId, userData, capture } = input
  const snapshot = await page.evaluate(() => window.api.studioDashboard.getSnapshot())
  const delivery = snapshot.events.filter(
    (event) => event.kind === 'delivery' && event.roomId === roomId
  )
  expect(delivery.some((event) => event.state === 'held')).toBe(true)
  expect(delivery.some((event) => event.state === 'working')).toBe(true)
  expect(delivery.some((event) => event.state === 'completed')).toBe(true)
  await page.evaluate(() => window.__store?.getState().openProjectExtension('studio-dashboard'))
  await expect(page.locator('[data-runtime-events]')).toBeVisible()
  const inspection = await page.evaluate(() => window.api.studioDashboard.runInspection())
  expect(inspection?.state).toBe('completed')
  const reports = readdirSync(join(userData, 'studio-inspections'))
  expect(reports.some((name) => name.endsWith('.json'))).toBe(true)
  expect(reports.some((name) => name.endsWith('.md'))).toBe(true)
  const json = reports.find((name) => name.endsWith('.json'))!
  expect(readFileSync(join(userData, 'studio-inspections', json), 'utf8')).not.toContain(
    'STUDIO_DM_QUESTION'
  )
  const diagnostic = await page.evaluate(() =>
    window.api.studioDashboard.exportDiagnostics(new Date().toISOString().slice(0, 10))
  )
  expect(diagnostic.events.length).toBeGreaterThan(0)
  expect(JSON.stringify(diagnostic)).not.toContain(roomId)
  const target = delivery.find((event) => event.state === 'held')!
  await page.evaluate(() => window.__store?.getState().openProjectExtension('agent-chats'))
  await electronApp.evaluate(({ BrowserWindow }, id) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('studioDashboard:openEvent', id)
    }
  }, target.id)
  await expect(page.locator(`[data-runtime-event="${target.id}"]`)).toBeVisible()
  await capture('runtime-event-recovery')
}
