import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'
import type { RoomV2Repository } from '../../../src/main/room-v2/room-v2-repository'
import {
  openMentionGrantRequest,
  mentionGrantAttentionId
} from '../../../src/main/room-v2/room-v2-mention-grant-requests'

declare global {
  var studioPendingFocusFixture: { restore: () => void } | undefined
}

/** Hidden Electron with a simulated foreground signal; no window is shown and no OS popup is sent. */
export async function verifyStudioPendingActions({
  page,
  electronApp,
  repository,
  roomId,
  cwd,
  capture
}: {
  page: Page
  electronApp: ElectronApplication
  repository: RoomV2Repository
  roomId: string
  cwd: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const original = win.isFocused.bind(win)
    globalThis.studioPendingFocusFixture = {
      restore: () => {
        win.isFocused = original
      }
    }
    win.isFocused = () => true
  })
  try {
    await page.evaluate(async () => {
      await window.__store?.getState().updateSettingsOrThrow({
        studioRuntimeParameters: { notificationBatchSeconds: 1, pendingToastSeconds: 30 }
      })
      window.__store?.getState().openSettingsPage()
    })
    const before = await page.evaluate(() => window.api.studioPendingActions.getSnapshot())
    const created = await page.evaluate(async (cwd) => {
      const session = await window.api.nativeChat.createSession({
        agent: 'codex',
        managedAgentId: 'e2e-room-grok',
        cwd
      })
      if (!session.ok) {
        throw new Error(session.error)
      }
      await window.api.nativeChat.send('codex', session.sessionId, 'STUDIO_PENDING_PERMISSION', {
        managedAgentId: 'e2e-room-grok',
        cwd,
        clientRequestId: 'studio-pending-permission'
      })
      return session.sessionId
    }, cwd)
    const now = new Date().toISOString()
    const approval = repository.appendEvent({
      schemaVersion: 2,
      id: 'pending-studio-request',
      idempotencyKey: 'pending-studio-request',
      roomId,
      type: 'message',
      actor: { kind: 'agent', id: 'e2e-room-codex' },
      correlationId: 'pending-studio-request',
      sourceRef: { kind: 'approval', id: 'pending-studio-request' },
      body: '【待你批准】STUDIO_PENDING_APPROVAL\nIsolated approval fixture',
      createdAt: now
    }).event
    const approvalId = 'studio-approval-pending-e2e'
    repository.putAttentionItem({
      schemaVersion: 2,
      id: approvalId,
      roomId,
      source: { kind: 'event', id: approval.id },
      category: 'approval_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    const mention = repository.appendEvent({
      schemaVersion: 2,
      id: 'pending-mention-request',
      idempotencyKey: 'pending-mention-request',
      roomId,
      type: 'message',
      actor: { kind: 'agent', id: 'e2e-room-codex' },
      correlationId: 'pending-mention-request',
      body: 'STUDIO_PENDING_MENTION: allow collaboration',
      createdAt: now
    }).event
    openMentionGrantRequest(repository, mention, now)
    // The fixture writes only its isolated database. A normal owner event invalidates the app projection.
    await page.evaluate(
      (roomId) =>
        window.api.roomV2.appendMessage({
          roomId,
          body: 'Pending action fixture ready',
          targetAgentIds: ['e2e-room-codex'],
          idempotencyKey: 'pending-fixture-refresh'
        }),
      roomId
    )
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.api.studioPendingActions.getSnapshot())).items.length
      )
      .toBe(before.items.length + 3)
    const badge = page.locator('[data-studio-pending-actions]')
    await expect(badge).toContainText(String(before.items.length + 3))
    await expect(
      page
        .locator('[data-sonner-toast]')
        .filter({ hasText: /need your attention|项待处理/ })
        .first()
    ).toBeVisible()
    expect(await page.evaluate(() => window.__store?.getState().activeProjectExtension)).not.toBe(
      'rooms'
    )
    await capture('pending-settings-toast')
    await badge.click()
    const pending = await page.evaluate(() => window.api.studioPendingActions.getSnapshot())
    const native = pending.items.find(
      (item) =>
        item.target.kind === 'native_approval' && item.target.request.binding.sessionId === created
    )
    if (native?.target.kind !== 'native_approval') {
      throw new Error('pending_native_fixture_missing')
    }
    const option = native.target.request.approval.options.find((item) =>
      /allow|approve|accept|允许|批准/i.test(item.label)
    )
    if (!option) {
      throw new Error('pending_native_option_missing')
    }
    const rows = page.locator('[data-pending-action]')
    await expect(rows.first()).toHaveAttribute('data-pending-action', native.id)
    await expect(page.locator('[data-studio-pending-popover]')).toHaveCSS('opacity', '1')
    await capture('pending-popover')
    await rows
      .filter({ hasText: 'STUDIO_PENDING_PERMISSION' })
      .getByRole('button', { name: option.label, exact: true })
      .click()
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.api.studioPendingActions.getSnapshot())).items.some(
          (item) => item.id === native.id
        )
      )
      .toBe(false)
    await rows
      .filter({ hasText: 'STUDIO_PENDING_APPROVAL' })
      .getByRole('button', { name: /^(Approve|批准)$/ })
      .click()
    await expect
      .poll(
        () => repository.listAttentionItems(roomId).find((item) => item.id === approvalId)?.status
      )
      .toBe('resolved')
    await rows
      .filter({ hasText: 'STUDIO_PENDING_MENTION' })
      .getByRole('button', { name: /^(Approve|批准)$/ })
      .click()
    await expect
      .poll(
        () =>
          repository
            .listAttentionItems(roomId)
            .find((item) => item.id === mentionGrantAttentionId(mention.id))?.status
      )
      .toBe('resolved')
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.api.studioPendingActions.getSnapshot())).items.length
      )
      .toBe(before.items.length)
    await capture('pending-resolved')
    await badge.click()
    await page.getByText('Agents', { exact: true }).click()
    await page.locator('[data-pending-action-settings]').scrollIntoViewIfNeeded()
    await capture('pending-notification-settings')
    const focusId = 'pending-focus-attention'
    repository.putAttentionItem({
      schemaVersion: 2,
      id: focusId,
      roomId,
      source: { kind: 'event', id: approval.id },
      category: 'human_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    await page.evaluate(
      (roomId) =>
        window.api.roomV2.appendMessage({
          roomId,
          body: 'Navigation fixture ready',
          targetAgentIds: ['e2e-room-codex'],
          idempotencyKey: 'pending-focus-refresh'
        }),
      roomId
    )
    await expect(badge).toContainText(String(before.items.length + 1))
    await badge.click()
    await page
      .locator('[data-pending-action]')
      .filter({ hasText: 'STUDIO_PENDING_APPROVAL' })
      .getByRole('button', { name: /^(Open|去处理)$/ })
      .click()
    await expect(page.locator(`#room-attention-${focusId}`)).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id))
      .toBe(`room-attention-${focusId}`)
    await capture('pending-room-navigation')
  } finally {
    await electronApp.evaluate(() => {
      globalThis.studioPendingFocusFixture?.restore()
      delete globalThis.studioPendingFocusFixture
    })
  }
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((win) => win.isVisible() || win.isFocused())
    )
  ).toBe(false)
}
