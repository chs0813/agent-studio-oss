import { writeFileSync } from 'node:fs'
import type { Page } from '@stablyai/playwright-test'
import type { RoomV2Repository } from '../../../src/main/room-v2/room-v2-repository'
import { expect } from './orca-app'

async function openPrivateChat(page: Page, agentId: string, cwd: string) {
  return page.evaluate(
    async ({ agentId, cwd }) => {
      const agent = (await window.api.managedAgents.list()).find((item) => item.id === agentId)
      if (!agent) {
        throw new Error('fixture_agent_missing')
      }
      const created = await window.api.nativeChat.createSession({
        agent: 'codex',
        managedAgentId: agentId,
        cwd
      })
      if (!created.ok) {
        throw new Error(created.error)
      }
      const state = window.__store?.getState()
      if (!state) {
        throw new Error('fixture_store_missing')
      }
      state.setAgentChatSession({
        id: `agent-chat:codex:${created.sessionId}`,
        ptyId: null,
        worktreeId: 'global-floating-terminal',
        title: agent.displayName,
        customTitle: agent.displayName,
        color: null,
        viewMode: 'chat',
        sortOrder: 0,
        createdAt: 0,
        launchAgent: 'codex',
        initialProviderSession: created.providerSession,
        managedAgentId: agentId,
        startupCwd: cwd
      })
      state.openProjectExtension('agent-chats')
      return created.sessionId
    },
    { agentId, cwd }
  )
}

/** Real queue and tool bridge, local Codex protocol peer, existing fixture Agent identities. */
export async function verifyStudioDirectMessages({
  page,
  repository,
  cwd,
  releaseFile,
  capture
}: {
  page: Page
  repository: RoomV2Repository
  cwd: string
  releaseFile: string
  capture: (name: string) => Promise<void>
}) {
  const before = repository.listRooms().length
  const sender = 'e2e-room-codex'
  const target = 'e2e-room-grok'
  const senderSession = await openPrivateChat(page, sender, cwd)
  const sent = await page.evaluate(
    async ({ senderSession, sender, target, cwd }) =>
      window.api.nativeChat.send('codex', senderSession, `STUDIO_DM_START_TARGET:${target}`, {
        managedAgentId: sender,
        cwd,
        clientRequestId: 'studio-dm-fixture-start'
      }),
    { senderSession, sender, target, cwd }
  )
  expect(sent.ok).toBe(true)
  const rows = () =>
    page.evaluate(async () => (await window.api.studioDashboard.getSnapshot()).directMessages)
  await expect
    .poll(
      async () =>
        (await rows()).filter((row) => row.fromAgentId === sender && row.toAgentId === target)
          .length
    )
    .toBe(1)
  const dm = (await rows()).find((row) => row.fromAgentId === sender && row.toAgentId === target)
  if (!dm) {
    throw new Error('fixture_dm_missing')
  }
  await page.locator('[data-project-extension="studio-dashboard"]').click()
  await expect(page.locator(`[data-dashboard-dm="${dm.dmId}"]`)).toBeVisible()
  await capture('direct-message-dashboard')
  await openPrivateChat(page, target, cwd)
  await expect(page.locator(`[data-agent-direct-message="${dm.dmId}"]`).first()).toBeVisible()
  await capture('direct-message-request')
  writeFileSync(releaseFile, 'release')
  await expect
    .poll(async () =>
      (await rows()).map(({ status, errorCode, replyItemId }) => ({
        status,
        errorCode,
        replyItemId
      }))
    )
    .toEqual([])
  const resumed = await openPrivateChat(page, sender, cwd)
  expect(resumed).toBe(senderSession)
  await expect(page.locator(`[data-agent-direct-message="${dm.dmId}"]`).first()).toContainText(
    'Direct reply'
  )
  await capture('direct-message-reply')
  expect(repository.listRooms()).toHaveLength(before)
}
