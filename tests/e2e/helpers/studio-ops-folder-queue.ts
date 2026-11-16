import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'
import { verifyStudioGlobalActivity } from './studio-ops-global-activity'
import { verifyStudioDashboard } from './studio-ops-dashboard'

export async function verifyStudioFolderQueue({
  page,
  roomId,
  cwd,
  releaseFile,
  hostLog,
  userData,
  capture
}: {
  page: Page
  roomId: string
  cwd: string
  releaseFile: string
  hostLog: string
  userData: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  const starts = () =>
    readFileSync(hostLog, 'utf8')
      .split('\n')
      .filter((s) => s === 'turn/start').length
  const before = starts()
  const ownerDelivery = page.evaluate(async (roomId) => {
    const event = await window.api.roomV2.appendMessage({
      roomId,
      targetAgentIds: ['e2e-room-codex'],
      body: 'STUDIO_OPS_HOLD_FOLDER',
      idempotencyKey: 'studio-ops-folder-owner'
    })
    await window.api.roomV2.deliverMessage(event, 'e2e-room-codex')
  }, roomId)
  await expect.poll(starts).toBe(before + 1)
  await page.evaluate(() =>
    window.api.roomV2.createRoom({
      title: 'Queue Navigation Decoy',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['e2e-room-codex'],
      idempotencyKey: 'studio-ops-folder-decoy'
    })
  )
  await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()
  await page.getByText('Queue Navigation Decoy', { exact: true }).click()
  await verifyStudioGlobalActivity(page, cwd, capture)
  const session = await page.evaluate(async (cwd) => {
    // Reuse the second Codex fixture identity already used by Room surface tests.
    await window.api.managedAgents.upsert({
      id: 'e2e-room-grok',
      system: 'codex',
      displayName: 'Grok Auto',
      workspaceId: 'global-floating-terminal',
      workspacePath: cwd,
      createdAt: '2026-08-29T12:00:00.000+08:00',
      lastOpenedAt: '2026-08-29T12:00:00.000+08:00',
      tabId: 'e2e-room-surface-tab'
    })
    const created = await window.api.nativeChat.createSession({
      agent: 'codex',
      managedAgentId: 'e2e-room-grok',
      cwd
    })
    if (!created.ok) {
      throw new Error(created.error)
    }
    const options = {
      managedAgentId: 'e2e-room-grok',
      cwd,
      clientRequestId: 'studio-ops-folder-waiter'
    }
    const sent = await window.api.nativeChat.send(
      'codex',
      created.sessionId,
      'STUDIO_OPS_QUEUED_MESSAGE',
      options
    )
    if (!sent.ok) {
      throw new Error(sent.error)
    }
    const store = window.__store?.getState()
    if (!store) {
      throw new Error('fixture_store_missing')
    }
    store.setAgentChatSession({
      id: `agent-chat:codex:${created.sessionId}`,
      ptyId: null,
      worktreeId: 'global-floating-terminal',
      title: 'Grok Auto',
      customTitle: 'Grok Auto',
      color: null,
      viewMode: 'chat',
      sortOrder: 0,
      createdAt: 0,
      launchAgent: 'codex',
      initialProviderSession: created.providerSession,
      managedAgentId: 'e2e-room-grok',
      startupCwd: cwd
    })
    store.openProjectExtension('agent-chats')
    return { sessionId: created.sessionId, options, itemId: sent.queueItemId }
  }, cwd)
  const snapshot = () =>
    page.evaluate(
      ({ sessionId, options }) => window.api.nativeChat.getQueue('codex', sessionId, options),
      session
    )
  await expect.poll(async () => (await snapshot()).blockedReason).toBe('folder_busy')
  const blocked = await snapshot()
  expect(blocked.items).toHaveLength(1)
  expect(blocked.items[0]).toMatchObject({
    id: session.itemId,
    status: 'queued',
    text: 'STUDIO_OPS_QUEUED_MESSAGE'
  })
  expect(blocked.folderHolder?.managedAgentId).toBe('e2e-room-codex')
  const block = page.locator('[data-native-chat-queue-block="folder_busy"]')
  await expect(block).toContainText('Studio Recovery Check')
  await expect(block).toContainText('E2E Codex')
  await expect(block).toContainText(/queued.*0 minutes|已排队 0 分钟/)
  await expect(page.getByText(/codex app-server returned no available models/)).toHaveCount(0)
  expect(starts()).toBe(before + 1)
  await capture('folder-queue-owner')
  await block.getByRole('button', { name: /^(Open blocking Room|查看占用群聊)$/ }).click()
  await expect(page.locator('[data-room-v2-timeline]')).toContainText('STUDIO_OPS_HOLD_FOLDER')
  await capture('folder-queue-navigation')
  await verifyStudioDashboard({ page, roomId, userData, capture })
  writeFileSync(releaseFile, 'release')
  await ownerDelivery
  await expect
    .poll(async () => (await snapshot()).items[0]?.status, { timeout: 30_000 })
    .toBe('completed')
  const completed = await snapshot()
  expect(completed.blockedReason).toBeUndefined()
  expect(completed.items[0]?.id).toBe(session.itemId)
  expect(starts()).toBe(before + 2)
  // A repeated submission identity must not create another attempt after folder release.
  await page.evaluate(
    ({ sessionId, options }) =>
      window.api.nativeChat.send('codex', sessionId, 'STUDIO_OPS_QUEUED_MESSAGE', options),
    session
  )
  expect((await snapshot()).items).toHaveLength(1)
  expect(starts()).toBe(before + 2)
}
