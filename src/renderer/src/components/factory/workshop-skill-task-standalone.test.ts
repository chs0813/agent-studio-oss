import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { buildAgentChatSessionTab } from '../sessions/agent-chat-session'
import { stageWorkshopSkillTask } from './workshop-skill-task'

const open = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../sessions/managed-agent-open', () => ({ openManagedAgent: open }))
const agent: ManagedAgentInstance = {
  id: 'easel-editor',
  system: 'codex',
  displayName: 'Editor',
  workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
  workspacePath: '/work',
  createdAt: '2026-11-01T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}
let saved: ReturnType<typeof useAppStore.getState>
beforeEach(() => {
  saved = useAppStore.getState()
  vi.clearAllMocks()
})
afterEach(() => useAppStore.setState(saved, true))

it('stages a tool prompt in the existing standalone native composer without sending or creating a tab', async () => {
  const session = buildAgentChatSessionTab({
    agent: 'codex',
    worktreeId: agent.workspaceId,
    providerSession: { key: 'session_id', id: 'provider-existing' },
    managedAgentId: agent.id
  })
  useAppStore.setState({
    agentChatSession: session,
    agentChatTabId: null,
    nativeChatLaunchDraftByTabId: {}
  })
  const originalTabs = useAppStore.getState().tabsByWorktree
  await stageWorkshopSkillTask(agent, 'Reviewed content task', 'studio-easel')
  expect(open).toHaveBeenCalledExactlyOnceWith(agent, 'studio-easel')
  expect(useAppStore.getState().nativeChatLaunchDraftByTabId[session.id]).toMatchObject({
    text: 'Reviewed content task',
    agent: 'codex'
  })
  expect(useAppStore.getState().agentChatSession).toBe(session)
  expect(useAppStore.getState().tabsByWorktree).toBe(originalTabs)
})

it('does not place a prompt in another Agent’s standalone conversation', async () => {
  useAppStore.setState({
    activeWorktreeId: FLOATING_TERMINAL_WORKTREE_ID,
    tabsByWorktree: {},
    agentChatSession: buildAgentChatSessionTab({
      agent: 'codex',
      worktreeId: agent.workspaceId,
      providerSession: { key: 'session_id', id: 'other' },
      managedAgentId: 'someone-else'
    }),
    nativeChatLaunchDraftByTabId: {}
  })
  await expect(stageWorkshopSkillTask(agent, 'task', 'studio-easel')).rejects.toThrow(
    'Role session is not ready'
  )
  expect(useAppStore.getState().nativeChatLaunchDraftByTabId).toEqual({})
})
