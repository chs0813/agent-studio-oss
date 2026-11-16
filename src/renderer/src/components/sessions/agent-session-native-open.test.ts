// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'
import { openAgentSession, openNativeAgentHistory } from './agent-session-open-flow'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }))

function history(system = 'workbuddy'): UnifiedSessionEntry {
  return {
    id: 'original-entry',
    source: 'runtime',
    system,
    sessionId: 'original-session',
    executionHostId: 'local',
    runId: null,
    title: 'Original project',
    cwd: '/original/project',
    branch: null,
    model: null,
    createdAt: null,
    modifiedAt: null,
    messageCount: 0,
    totalTokens: 0,
    resumability: 'recoverable',
    running: false,
    canResume: false,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null
  }
}

function agent(entry: UnifiedSessionEntry): AgentInstanceEntry {
  return {
    id: 'workbuddy:original',
    system: 'workbuddy',
    title: 'Original project',
    status: 'history',
    running: false,
    canOpen: true,
    focusEntry: null,
    historyEntry: entry,
    sessions: [entry],
    sessionCount: 1,
    messageCount: 0,
    modifiedAt: null,
    cwd: entry.cwd
  }
}

describe('original native history directory opening', () => {
  let store: ReturnType<typeof useAppStore.getState>
  const selectAgent = vi.fn()
  const selectSession = vi.fn()
  const selection = { selectAgent, selectSession }

  beforeEach(() => {
    vi.clearAllMocks()
    store = {
      ...useAppStore.getInitialState(),
      settings: null,
      updateSettings: vi.fn().mockResolvedValue(undefined),
      tabsByWorktree: {},
      unifiedTabsByWorktree: {},
      tabBarOrderByWorktree: {},
      browserTabsByWorktree: {},
      openFiles: [],
      allWorktrees: () => [],
      setActiveWorktree: vi.fn(),
      setActiveTab: vi.fn(),
      setActiveTabType: vi.fn(),
      setActiveView: vi.fn(),
      setTabViewMode: vi.fn(),
      setTabBarOrder: vi.fn(),
      setAgentChatSession: vi.fn((tab: TerminalTab | null) => {
        store.agentChatSession = tab
      }),
      openProjectExtension: vi.fn(
        (extension: ReturnType<typeof useAppStore.getState>['activeProjectExtension']) => {
          store.activeProjectExtension = extension
        }
      ),
      createTab: vi.fn((worktreeId, _command, _shell, options) => {
        const tab: TerminalTab = {
          id: 'native-chat',
          worktreeId,
          ptyId: null,
          title: 'Terminal',
          customTitle: null,
          color: null,
          sortOrder: 0,
          createdAt: 0,
          ...options
        }
        store.tabsByWorktree[worktreeId] = [tab]
        return tab
      })
    }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        managedAgents: { list: async () => [] },
        roomV2: { findSessionLocation: async () => null }
      }
    })
    vi.spyOn(useAppStore, 'getState').mockImplementation(() => store)
  })

  afterEach(() => vi.restoreAllMocks())

  it('opens a runtime original thread on the sessions page without a terminal tab', async () => {
    const entry = history()
    const openNativeHistory = vi.fn((value: AgentInstanceEntry, row: UnifiedSessionEntry) =>
      openNativeAgentHistory(value, row, selection)
    )
    const options = {
      selectAgent,
      openManaged: vi.fn(),
      openNativeHistory,
      launchingAgentIds: new Set<string>()
    }
    await openAgentSession(agent(entry), options)
    await openAgentSession(agent(entry), options)
    expect(openNativeHistory).toHaveBeenCalledTimes(2)
    expect(store.createTab).not.toHaveBeenCalled()
    expect(store.setAgentChatSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'agent-chat:workbuddy:original-session',
        worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
        launchAgent: 'workbuddy',
        initialProviderSession: { key: 'session_id', id: 'original-session' },
        startupCwd: '/original/project'
      })
    )
    expect(store.openProjectExtension).toHaveBeenCalledWith('agent-chats')
    expect(selectSession).toHaveBeenLastCalledWith('original-session')
    expect(options.openManaged).not.toHaveBeenCalled()
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw'])(
    'opens the native history of %s without a terminal tab',
    async (system) => {
      const entry = history(system)
      expect(await openNativeAgentHistory(agent(entry), entry, selection)).toBe(true)
      expect(store.createTab).not.toHaveBeenCalled()
      expect(store.setAgentChatSession).toHaveBeenCalledWith(
        expect.objectContaining({
          launchAgent: system,
          initialProviderSession: { key: 'session_id', id: 'original-session' }
        })
      )
    }
  )

  it('does not take over a remote owner or use process identity as a native session', async () => {
    const remote: UnifiedSessionEntry = { ...history(), executionHostId: 'ssh:original-host' }
    expect(await openNativeAgentHistory(agent(remote), remote, selection)).toBe(true)
    const process = { ...history(), sessionId: 'process:123' }
    expect(await openNativeAgentHistory(agent(process), process, selection)).toBe(false)
    expect(store.createTab).not.toHaveBeenCalled()
    expect(store.setAgentChatSession).not.toHaveBeenCalled()
    expect(selectSession).not.toHaveBeenCalled()
  })
})

it('history selection follows the registered primary instead of the clicked older private session', async () => {
  const registered = {
    id: 'registered-codex',
    system: 'codex' as const,
    displayName: 'Agent',
    workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
    workspacePath: '/current',
    providerSession: { key: 'session_id' as const, id: 'primary' },
    createdAt: '2026-11-07T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }
  const saved = useAppStore.getState()
  const api = window.api
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: { list: async () => [registered] },
      roomV2: { findSessionLocation: async () => null }
    }
  })
  const selectSession = vi.fn()
  try {
    const entry = { ...history('codex'), sessionId: 'earlier' }
    await openNativeAgentHistory({ ...agent(entry), managed: registered }, entry, {
      selectAgent: vi.fn(),
      selectSession
    })
    expect(useAppStore.getState().agentChatSession?.initialProviderSession?.id).toBe('primary')
    expect(selectSession).toHaveBeenCalledWith('primary')
  } finally {
    useAppStore.setState(saved, true)
    Object.defineProperty(window, 'api', { configurable: true, value: api })
  }
})
