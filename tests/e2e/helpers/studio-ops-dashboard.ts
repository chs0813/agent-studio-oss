import { join } from 'node:path'
import type { Page } from '@stablyai/playwright-test'
import { CollaborationKernelRepository } from '../../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../../../src/main/room-v2/room-v2-repository'
import Database from '../../../src/main/sqlite/sync-database'
import { dashboardTicket } from '../../../src/shared/studio-ops-dashboard.fixture'
import { expect } from './orca-app'

/** All data belongs to the test app's isolated userData; no production paths or model calls. */
export async function verifyStudioDashboard({
  page,
  roomId,
  userData,
  capture
}: {
  page: Page
  roomId: string
  userData: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  const path = join(userData, 'collaboration-kernel.sqlite')
  const kernel = new CollaborationKernelRepository(path)
  const rooms = new RoomV2Repository(join(userData, 'room-v2.sqlite'))
  const ids = Array.from({ length: 60 }, (_, i) => `dashboard-fixture-${i}`)
  const viewport =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })))
  try {
    for (const [index, ticketId] of ids.entries()) {
      const missing = index >= 12 && index < 17
      const at = new Date(Date.now() - 48 * 3_600_000).toISOString()
      kernel.tickets.create(
        dashboardTicket({
          ticketId,
          title: `Dashboard ticket ${index}`,
          department:
            index < 12 ? 'Development' : missing ? 'Business and documentation' : 'Operations',
          status: missing ? 'waiting' : 'open',
          waitingReason: missing ? 'department_missing' : null,
          dispatch: missing ? null : { roomId, eventId: ticketId, leadAgentId: 'e2e-room-codex' },
          createdAt: at,
          updatedAt: at
        })
      )
    }
    await page.locator('[data-project-extension="studio-dashboard"]').click()
    const dashboard = page.locator('[data-studio-dashboard]')
    await expect(dashboard.locator('[data-dashboard-ticket]')).toHaveCount(60)
    await expect(dashboard.locator('[data-dashboard-ticket][data-stalled="true"]')).toHaveCount(55)
    await expect(dashboard.locator('[data-dashboard-activity="e2e-room-codex"]')).toContainText(
      'Studio Recovery Check'
    )
    await capture('dashboard-active-and-stalled')
    rooms.appendEvent({
      schemaVersion: 2,
      id: 'dashboard-fixture-progress',
      idempotencyKey: 'dashboard-fixture-progress',
      roomId,
      type: 'message',
      actor: { kind: 'agent', id: 'e2e-room-codex' },
      correlationId: ids[0],
      body: 'Dashboard fixture progress',
      createdAt: new Date().toISOString()
    })
    await page.evaluate(
      (roomId) =>
        window.api.roomV2.appendMessage({
          roomId,
          body: 'Dashboard fixture invalidation',
          idempotencyKey: 'dashboard-fixture-invalidation'
        }),
      roomId
    )
    await expect(
      dashboard.locator('[data-dashboard-ticket="dashboard-fixture-0"]')
    ).toHaveAttribute('data-stalled', 'false')
    await expect(dashboard.locator('[data-dashboard-ticket][data-stalled="true"]')).toHaveCount(54)
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
        )
      )
      .toBe(true)
    await capture('dashboard-narrow-1000')
    await dashboard.getByRole('button', { name: 'Studio Recovery Check', exact: true }).click()
    await expect(page.locator('[data-room-v2-timeline]')).toContainText('STUDIO_OPS_HOLD_FOLDER')
  } finally {
    await page.setViewportSize(viewport)
    const db = new Database(path)
    try {
      const remove = db.prepare('DELETE FROM studio_tickets WHERE ticket_id = ?')
      for (const id of ids) {
        remove.run(id)
      }
    } finally {
      db.close()
    }
    rooms.close()
    kernel.close()
  }
}
