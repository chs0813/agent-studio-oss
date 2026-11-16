/**
 * Room v2 persistence crosses the real main/preload/renderer boundary and a
 * full Electron restart. The DOM assertions prove the user-visible outcome;
 * setup uses only public preload APIs and the E2E store navigation hook.
 */
import type { ElectronApplication } from '@stablyai/playwright-test'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'

test('persists a Room, its managed Agent membership and messages across restart @studio', async ({
  browserName: _browserName
}, testInfo) => {
  test.setTimeout(180_000)
  const session = createRestartSession(testInfo)
  let firstApp: ElectronApplication | null = null
  let secondApp: ElectronApplication | null = null
  try {
    const first = await session.launch()
    firstApp = first.app
    await first.page.evaluate(async () => {
      await window.api.managedAgents.upsert({
        id: 'e2e-room-codex',
        system: 'codex',
        displayName: 'E2E Codex',
        workspaceId: 'e2e-room-workspace',
        workspacePath: null,
        providerSession: { key: 'session_id', id: 'e2e-room-codex-session' },
        createdAt: '2026-08-29T12:00:00.000+08:00',
        lastOpenedAt: '2026-08-29T12:00:00.000+08:00',
        tabId: 'e2e-room-tab'
      })
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      store.getState().openProjectExtension('rooms')
    })

    await expect(first.page.locator('[data-room-list-pane] header h1')).toBeVisible()
    await first.page.locator('[data-room-create-entry]').click()
    await first.page.getByLabel(/^(Room name|Room 名称)$/).fill('Cold Room')
    await first.page.getByRole('checkbox').check()
    await first.page.getByRole('button', { name: /^(Create Room|创建 Room)$/ }).click()
    await expect(
      first.page.locator('[data-room-detail-pane]').getByRole('heading', { name: 'Cold Room' })
    ).toBeVisible()
    await first.page.getByLabel(/^(Room message|Room 消息)$/).fill('ROOM_V2_COLD_OK')
    await first.page.getByRole('button', { name: /^(Send|发送)$/ }).click()
    await expect(
      first.page.locator('[data-room-v2-timeline]').getByText('ROOM_V2_COLD_OK')
    ).toBeVisible()

    // A later Room must not steal the user's last selection on restart.
    await first.page.locator('[data-room-create-entry]').click()
    await first.page.getByLabel(/^(Room name|Room 名称)$/).fill('Second Room')
    await first.page.getByRole('checkbox').check()
    await first.page.getByRole('button', { name: /^(Create Room|创建 Room)$/ }).click()
    await expect(
      first.page.locator('[data-room-detail-pane]').getByRole('heading', { name: 'Second Room' })
    ).toBeVisible()
    await first.page.getByRole('button', { name: /^Cold Room，/ }).click()
    await expect(
      first.page.locator('[data-room-detail-pane]').getByRole('heading', { name: 'Cold Room' })
    ).toBeVisible()
    await first.page.evaluate(async () => {
      const rooms = await window.api.roomV2.listRooms({})
      const other = rooms.find(({ room }) => room.title === 'Second Room')!
      await window.api.roomV2.appendMessage({
        roomId: other.room.id,
        body: 'Unread while away',
        idempotencyKey: 'e2e-unread'
      })
    })

    await session.close(firstApp)
    firstApp = null

    const second = await session.launch()
    secondApp = second.app
    await second.page.evaluate(() => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      store.getState().openProjectExtension('rooms')
    })

    await expect(
      second.page.locator('[data-room-detail-pane]').getByRole('heading', { name: 'Cold Room' })
    ).toBeVisible({
      timeout: 15_000
    })
    await expect(
      second.page
        .locator('[data-room-member-status-section]')
        .getByText('E2E Codex', { exact: true })
    ).toBeVisible()
    await expect(
      second.page.locator('[data-room-v2-timeline]').getByText('ROOM_V2_COLD_OK')
    ).toBeVisible()
    await expect(second.page.getByRole('button', { name: /^Cold Room，/ })).toHaveAttribute(
      'data-current',
      'true'
    )
    await expect(second.page.getByRole('button', { name: /^Second Room，/ })).toBeVisible()
    await expect(
      second.page
        .getByRole('button', { name: /^Second Room，/ })
        .locator('[data-room-unread-count]')
    ).toHaveText('1')
    await expect(second.page.getByRole('button', { name: /^Imported / })).toHaveCount(0)
  } finally {
    for (const app of [secondApp, firstApp]) {
      if (!app) {
        continue
      }
      try {
        await session.close(app)
      } catch {
        // best-effort cleanup after the assertion failure
      }
    }
    await session.dispose()
  }
})
