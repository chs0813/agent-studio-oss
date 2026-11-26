// @vitest-environment happy-dom
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { readPendingRoomFocus, setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import {
  agentChatSessionTabId,
  buildAgentChatSessionTab,
  isAgentChatSessionTabId,
  openAgentChatSession
} from './agent-chat-session'

const target = {
  agent: 'claude' as const,
  worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
  providerSession: { key: 'session_id' as const, id: 'session-a' },
  managedAgentId: 'managed-a',
  cwd: '/work',
  title: '測試·Claude'
}

const findLocation = vi.fn()
const listAgents = vi.fn()
const registered = {
  id: 'managed-a',
  system: 'claude' as const,
  displayName: target.title,
  workspaceId: target.worktreeId,
  workspacePath: '/current/work',
  createdAt: '2026-11-07T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: target.providerSession
}
const originalApi = window.api
vi.mock('sonner', () => ({
  toast: { loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), message: vi.fn() }
}))

let saved: ReturnType<typeof useAppStore.getState>
beforeEach(() => {
  saved = useAppStore.getState()
  vi.clearAllMocks()
  setPendingRoomFocus(null)
  findLocation.mockReset().mockResolvedValue(null)
  listAgents.mockReset().mockResolvedValue([registered])
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { list: listAgents }, roomV2: { findSessionLocation: findLocation } }
  })
})
afterEach(() => {
  useAppStore.setState(saved, true)
  Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
})

it('reuses the same standalone session in Easel and Sessions without creating a terminal tab', async () => {
  useAppStore.setState({
    agentChatSession: null,
    agentChatTabId: null,
    activeProjectExtension: null
  })
  const originalTabs = useAppStore.getState().tabsByWorktree
  await openAgentChatSession({ ...target, destination: 'studio-easel' })
  const easelSession = useAppStore.getState().agentChatSession
  expect(useAppStore.getState().activeProjectExtension).toBe('studio-easel')
  expect(easelSession?.id).toBe(agentChatSessionTabId('claude', 'session-a'))
  useAppStore.getState().openProjectExtension('agent-chats')
  expect(useAppStore.getState().agentChatSession).toBe(easelSession)
  expect(useAppStore.getState().tabsByWorktree).toBe(originalTabs)
})

it('builds a tab-shaped record that names no real tab', () => {
  const tab = buildAgentChatSessionTab(target)
  expect(tab).toMatchObject({
    id: agentChatSessionTabId('claude', 'session-a'),
    ptyId: null,
    viewMode: 'chat',
    launchAgent: 'claude',
    managedAgentId: 'managed-a',
    initialProviderSession: target.providerSession,
    startupCwd: '/work',
    customTitle: '測試·Claude'
  })
  expect(isAgentChatSessionTabId(tab.id)).toBe(true)
  expect(isAgentChatSessionTabId('tab-1')).toBe(false)
})

it('opens the chat on the sessions page without adding a tab, and a tab selection replaces it', async () => {
  useAppStore.setState({ agentChatTabId: 'tab-old', activeProjectExtension: null })
  const tabsBefore = useAppStore.getState().tabsByWorktree
  await openAgentChatSession(target)
  const state = useAppStore.getState()
  expect(state.activeProjectExtension).toBe('agent-chats')
  expect(state.agentChatTabId).toBeNull()
  expect(state.agentChatSession?.id).toBe('agent-chat:claude:session-a')
  expect(state.tabsByWorktree).toBe(tabsBefore)
  state.selectAgentChatTab('tab-1')
  expect(useAppStore.getState().agentChatSession).toBeNull()
})

it('routes a Room session to that Room without replacing the private conversation', async () => {
  const privateTab = buildAgentChatSessionTab({
    ...target,
    providerSession: { key: 'session_id', id: 'private' }
  })
  useAppStore.setState({ agentChatSession: privateTab, activeProjectExtension: 'agent-chats' })
  findLocation.mockResolvedValue({ roomId: 'room-a', title: 'Engineering' })
  await openAgentChatSession(target)
  expect(findLocation).toHaveBeenCalledWith({
    provider: 'claude',
    agentId: 'managed-a',
    sessionId: 'session-a'
  })
  expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
  expect(useAppStore.getState().agentChatSession).toBe(privateTab)
  expect(readPendingRoomFocus()?.target).toEqual({ kind: 'room', roomId: 'room-a' })
  expect(localStorage.getItem('agent-studio.room-selected-id')).toBe('room-a')
})

it('keeps the current view while locating the session, including a failed lookup', async () => {
  const privateTab = buildAgentChatSessionTab(target)
  useAppStore.setState({ agentChatSession: privateTab, activeProjectExtension: 'agent-chats' })
  let rejectLookup: (error: Error) => void = () => {}
  findLocation.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectLookup = reject
      })
  )
  const opening = openAgentChatSession({
    ...target,
    providerSession: { key: 'session_id', id: 'room-session' }
  })
  expect(useAppStore.getState().agentChatSession).toBe(privateTab)
  await vi.waitFor(() => expect(findLocation).toHaveBeenCalled())
  rejectLookup(new Error('offline'))
  expect(await opening).toBe(false)
  expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
  expect(useAppStore.getState().agentChatSession).toBe(privateTab)
})

it.each([
  'claude',
  'codex',
  'grok',
  'hermes',
  'openclaw',
  'opencode',
  'workbuddy',
  'antigravity'
] as const)('routes %s Room conversations through the same owner', async (agent) => {
  listAgents.mockResolvedValue([{ ...registered, system: agent }])
  findLocation.mockResolvedValue({ roomId: 'shared-room', title: 'Team' })
  useAppStore.setState({ agentChatSession: null, activeProjectExtension: 'agent-chats' })
  await openAgentChatSession({ ...target, agent })
  expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
  expect(useAppStore.getState().agentChatSession).toBeNull()
})

it.each([
  'claude',
  'codex',
  'grok',
  'hermes',
  'openclaw',
  'opencode',
  'workbuddy',
  'antigravity'
] as const)(
  'redirects %s earlier private sessions to its only registered primary',
  async (agent) => {
    listAgents.mockResolvedValue([
      {
        ...registered,
        system: agent,
        providerSession: {
          key: 'session_id',
          id: 'current-primary',
          transcriptPath: '/current/transcript'
        }
      }
    ])
    await openAgentChatSession({
      ...target,
      agent,
      cwd: '/old/work',
      providerSession: {
        key: 'session_id',
        id: 'earlier-private',
        transcriptPath: '/old/transcript'
      }
    })
    expect(useAppStore.getState().agentChatSession).toMatchObject({
      id: `agent-chat:${agent}:current-primary`,
      initialProviderSession: {
        key: 'session_id',
        id: 'current-primary',
        transcriptPath: '/current/transcript'
      },
      startupCwd: '/current/work'
    })
  }
)

it.each([undefined, 'removed-agent'])(
  'opens ordinary history when no registered Agent owns it (id=%s)',
  async (managedAgentId) => {
    listAgents.mockResolvedValue([])
    useAppStore.setState({ agentChatSession: null })
    expect(
      await openAgentChatSession({
        ...target,
        managedAgentId,
        providerSession: {
          key: 'session_id',
          id: 'ordinary-history',
          transcriptPath: '/history/log.jsonl'
        }
      })
    ).toBe(true)
    expect(useAppStore.getState().agentChatSession?.initialProviderSession).toEqual({
      key: 'session_id',
      id: 'ordinary-history',
      transcriptPath: '/history/log.jsonl'
    })
    expect(findLocation).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  }
)

it('keeps the current session when the registry IPC throws, including ordinary history', async () => {
  const original = buildAgentChatSessionTab(target)
  useAppStore.setState({ agentChatSession: original })
  listAgents.mockRejectedValue(new Error('IPC unavailable'))
  expect(
    await openAgentChatSession({
      ...target,
      managedAgentId: undefined,
      providerSession: { key: 'session_id', id: 'history' }
    })
  ).toBe(false)
  expect(useAppStore.getState().agentChatSession).toBe(original)
  expect(toast.error).toHaveBeenCalledOnce()
})

it.each(['openclaw', 'workbuddy'] as const)(
  'keeps the named original %s execution-binding protection when normalizing its UI',
  async (agent) => {
    listAgents.mockResolvedValue([
      { ...registered, system: agent, nativeGroupKey: `${agent}:agent:original` }
    ])
    await openAgentChatSession({
      ...target,
      agent,
      providerSession: { key: 'session_id', id: 'earlier' }
    })
    const tab = useAppStore.getState().agentChatSession
    expect(tab?.initialProviderSession?.id).toBe(registered.providerSession.id)
    expect(tab).not.toHaveProperty('managedAgentId')
  }
)

it('entering the private collection drops a legacy canvas tab even when it is the active terminal', () => {
  useAppStore.setState({
    agentChatTabId: 'legacy-canvas',
    activeTabId: 'legacy-canvas',
    agentChatSession: null,
    activeProjectExtension: 'studio-easel'
  })
  useAppStore.getState().openProjectExtension('agent-chats')
  expect(useAppStore.getState().agentChatTabId).toBeNull()
  expect(useAppStore.getState().agentChatSession).toBeNull()
})

it('opens the Agent current session for a session it was renewed away from', async () => {
  listAgents.mockResolvedValue([
    {
      ...registered,
      providerSession: { key: 'session_id', id: 'session-new' },
      retiredProviderSessionIds: ['session-a']
    }
  ])
  const { managedAgentId: _unbound, ...listed } = target
  await openAgentChatSession(listed)
  const opened = useAppStore.getState().agentChatSession
  expect(opened?.id).toBe(agentChatSessionTabId('claude', 'session-new'))
  expect(opened?.managedAgentId).toBe('managed-a')
  expect(toast.message).toHaveBeenCalledTimes(1)
})
