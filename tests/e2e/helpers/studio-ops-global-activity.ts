import type { Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'

/** Uses the already-running Room turn and stable Agent; these private sessions send no turn. */
export async function verifyStudioGlobalActivity(
  page: Page,
  cwd: string,
  capture: (name: string) => Promise<void>
): Promise<void> {
  await page.evaluate(() => window.__store?.getState().setRightSidebarOpen(true))
  const status = page.locator('[data-agent-global-activity="e2e-room-codex"]')
  await expect(status).toContainText('Studio Recovery Check')
  await capture('global-activity-other-room')
  await status.click()
  await expect(page.locator('[data-room-v2-timeline]')).toContainText('STUDIO_OPS_HOLD_FOLDER')
  await capture('global-activity-room-navigation')
  for (let index = 0; index < 2; index++) {
    await page.evaluate(
      async ({ cwd, index }) => {
        // Session creation normally resumes the Agent's primary chat; isolate two fresh fixture chats.
        const agent = (await window.api.managedAgents.list()).find(
          (item) => item.id === 'e2e-room-codex'
        )
        if (!agent) {
          throw new Error('fixture_agent_missing')
        }
        await window.api.managedAgents.upsert({
          ...agent,
          providerSession: undefined,
          providerSessionLifecycle: undefined
        })
        const created = await window.api.nativeChat.createSession({
          agent: 'codex',
          managedAgentId: 'e2e-room-codex',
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
          title: `E2E Codex ${index + 1}`,
          customTitle: `E2E Codex ${index + 1}`,
          color: null,
          viewMode: 'chat',
          sortOrder: 0,
          createdAt: 0,
          launchAgent: 'codex',
          initialProviderSession: created.providerSession,
          managedAgentId: 'e2e-room-codex',
          startupCwd: cwd
        })
        state.openProjectExtension('agent-chats')
      },
      { cwd, index }
    )
    await expect(status).toContainText('Studio Recovery Check')
    await capture(`global-activity-private-${index + 1}`)
    await status.click()
    await expect(page.locator('[data-room-v2-timeline]')).toContainText('STUDIO_OPS_HOLD_FOLDER')
  }
  await page.getByText('Queue Navigation Decoy', { exact: true }).click()
}
