import { beforeEach, expect, it, vi } from 'vitest'
import type * as AgentChatSession from '../sessions/agent-chat-session'

const state = vi.hoisted(() => ({
  current: {} as Record<string, unknown>
}))
const openAgentChatSession = vi.hoisted(() => vi.fn(async () => true))

vi.mock('../../store', () => ({ useAppStore: { getState: () => state.current } }))
vi.mock('./native-chat-workspace-id', () => ({ nativeChatWorkspaceId: () => 'ws' }))
vi.mock('../sessions/managed-agent-registry', () => ({
  updateManagedAgentInstance: vi.fn(async () => [])
}))
vi.mock('../sessions/agent-chat-session', async (importOriginal) => ({
  ...(await importOriginal<typeof AgentChatSession>()),
  openAgentChatSession
}))

import { agentChatSessionTabId } from '../sessions/agent-chat-session'
import { takeContinuation } from './native-chat-renew-advice'
import { renewNativeChatSession } from './native-chat-session-renew'

const created = { key: 'session_id' as const, id: 'new-session' }

beforeEach(() => {
  openAgentChatSession.mockClear()
  vi.stubGlobal('window', {
    api: {
      nativeChat: { createSession: vi.fn(async () => ({ ok: true, providerSession: created })) }
    }
  })
})

it('holds the handover under the renewed standalone chat before that chat opens', async () => {
  const oldTab = agentChatSessionTabId('claude', 'old-session')
  const newTab = agentChatSessionTabId('claude', created.id)
  state.current = {
    agentChatSession: { id: oldTab, launchAgent: 'claude', worktreeId: 'w', title: 'Manager' },
    bindTerminalTabAgent: vi.fn()
  }
  openAgentChatSession.mockImplementationOnce(async () => {
    expect(takeContinuation(newTab)).toBe('handover')
    return true
  })
  const result = await renewNativeChatSession({
    agent: 'claude',
    managedAgentId: 'agent-1',
    tabId: oldTab,
    continuation: 'handover'
  })
  expect(result).toEqual({ ok: true })
  expect(openAgentChatSession).toHaveBeenCalledWith(
    expect.objectContaining({ providerSession: created, managedAgentId: 'agent-1' })
  )
  expect(takeContinuation(oldTab)).toBeNull()
})

it('keeps the handover on a terminal tab, whose id does not change', async () => {
  const bindTerminalTabAgent = vi.fn()
  state.current = { agentChatSession: null, bindTerminalTabAgent }
  await renewNativeChatSession({
    agent: 'claude',
    managedAgentId: 'agent-1',
    tabId: 'tab-1',
    continuation: 'handover'
  })
  expect(bindTerminalTabAgent).toHaveBeenCalledWith(
    expect.objectContaining({ tabId: 'tab-1', providerSession: created })
  )
  expect(takeContinuation('tab-1')).toBe('handover')
})
