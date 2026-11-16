import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetConnectionIdFromState = vi.hoisted(() =>
  vi.fn(() => null as string | null | undefined)
)
const mockGetAppState = vi.hoisted(() => vi.fn())
const mockLaunchAgentInNewTab = vi.hoisted(() => vi.fn())

vi.mock('@/store', () => ({
  useAppStore: {
    getState: mockGetAppState
  }
}))
vi.mock('@/lib/launch-agent-in-new-tab', () => ({
  launchAgentInNewTab: mockLaunchAgentInNewTab
}))
vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }
}))
vi.mock('@/lib/connection-context', () => ({
  getConnectionIdFromState: mockGetConnectionIdFromState
}))
vi.mock('@/lib/worktree-runtime-owner', () => ({
  getRuntimeEnvironmentIdForWorktree: () => null
}))
vi.mock('@/runtime/web-runtime-session', () => ({
  isWebRuntimeSessionActive: () => false
}))
vi.mock('./managed-agent-registry', () => ({
  updateManagedAgentInstance: vi.fn(
    async (_id: string, updates: { providerSession?: { id: string } }) => [
      { id: 'managed-agent-1', ...updates }
    ]
  )
}))

import {
  ensureManagedAgentCreatedSession,
  managedAgentLaunchArgs,
  openManagedAgent,
  resolveReusableManagedAgentTab
} from './managed-agent-open'
import { updateManagedAgentInstance } from './managed-agent-registry'
import { launchManagedAgent } from './managed-agent-launch'

const EXISTING = {
  worktreeId: 'wt-agent',
  tab: { id: 'tab-agent' }
}

function managedOpenStore(closeProjectExtension = vi.fn()) {
  return {
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    settings: { experimentalNativeChat: true },
    activeWorktreeId: 'wt-agent',
    allWorktrees: () => [{ id: 'wt-agent' }],
    tabsByWorktree: {
      'wt-agent': [{ id: 'tab-agent', managedAgentId: 'managed-agent-1', ptyId: 'pty-agent' }]
    },
    ptyIdsByTabId: {},
    unifiedTabsByWorktree: {},
    bindTerminalTabAgent: vi.fn(),
    updateTabTitle: vi.fn(),
    setActiveWorktree: vi.fn(),
    setActiveTab: vi.fn(),
    setActiveTabType: vi.fn(),
    setActiveView: vi.fn(),
    setTabViewMode: vi.fn(),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    closeProjectExtension,
    closeTab: vi.fn(),
    activeProjectExtension: null,
    setAgentChatSession: vi.fn(),
    openProjectExtension: vi.fn()
  }
}

const MANAGED_AGENT = {
  id: 'managed-agent-1',
  system: 'claude' as const,
  displayName: 'Claude',
  workspaceId: 'wt-agent',
  workspacePath: '/workspace',
  createdAt: '2026-08-27T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: 'tab-agent'
}

describe('openManagedAgent surface activation', () => {
  it('does not launch a native-only WorkBuddy Agent through the terminal fallback', async () => {
    const instance = { ...MANAGED_AGENT, system: 'workbuddy' as const }
    await expect(launchManagedAgent(instance, 'wt-agent')).resolves.toBeNull()
    expect(mockLaunchAgentInNewTab).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    mockLaunchAgentInNewTab.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens an exact local native session on the sessions page without probing a terminal process', async () => {
    const base = managedOpenStore()
    const providerSession = { key: 'session_id', id: 'native-session-a' } as const
    const store = {
      ...base,
      tabsByWorktree: {
        'wt-agent': [
          {
            id: 'tab-agent',
            managedAgentId: MANAGED_AGENT.id,
            launchAgent: 'claude',
            viewMode: 'chat',
            initialProviderSession: providerSession
          }
        ]
      }
    }
    const getForegroundProcess = vi.fn().mockResolvedValue(null)
    // Main still checks a Claude session for a vanished transcript; here it is intact.
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: providerSession.id,
      providerSession
    })
    mockGetAppState.mockReturnValue(store)
    vi.stubGlobal('window', {
      api: {
        managedAgents: { list: async () => [{ ...MANAGED_AGENT, providerSession }] },
        roomV2: { findSessionLocation: vi.fn().mockResolvedValue(null) },
        nativeChat: { createSession },
        pty: { getForegroundProcess }
      }
    })

    await openManagedAgent({ ...MANAGED_AGENT, providerSession })

    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'claude', managedAgentId: MANAGED_AGENT.id })
    )
    // The chat opens on the sessions page; its old chat tab is neither reused nor closed here.
    expect(store.setAgentChatSession).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'agent-chat:claude:native-session-a',
        managedAgentId: MANAGED_AGENT.id,
        initialProviderSession: providerSession,
        startupCwd: '/workspace'
      })
    )
    expect(store.openProjectExtension).toHaveBeenCalledWith('agent-chats')
    expect(vi.mocked(updateManagedAgentInstance).mock.calls.at(-1)?.[1]).not.toHaveProperty(
      'providerSession'
    )
    expect(store.setActiveTab).not.toHaveBeenCalled()
    expect(getForegroundProcess).not.toHaveBeenCalled()
    expect(store.closeTab).not.toHaveBeenCalled()
    expect(mockLaunchAgentInNewTab).not.toHaveBeenCalled()
  })

  it('dismisses the Agent directory after focusing a live managed tab', async () => {
    const closeProjectExtension = vi.fn()
    mockGetAppState.mockReturnValue(managedOpenStore(closeProjectExtension))
    vi.stubGlobal('window', {
      api: { pty: { getForegroundProcess: vi.fn().mockResolvedValue('claude') } }
    })

    await openManagedAgent(MANAGED_AGENT)

    expect(closeProjectExtension).toHaveBeenCalledOnce()
    expect(mockLaunchAgentInNewTab).not.toHaveBeenCalled()
  })

  it('opens a named original WorkBuddy thread without replacing its native binding or session', async () => {
    const providerSession = { key: 'session_id', id: 'original-session' } as const
    const store = {
      ...managedOpenStore(),
      tabsByWorktree: {
        'wt-agent': [
          {
            id: 'original-tab',
            launchAgent: 'workbuddy',
            viewMode: 'chat',
            initialProviderSession: providerSession
          }
        ]
      }
    }
    const createSession = vi.fn()
    const getForegroundProcess = vi.fn()
    mockGetAppState.mockReturnValue(store)
    vi.stubGlobal('window', {
      api: {
        managedAgents: {
          list: async () => [
            {
              ...MANAGED_AGENT,
              system: 'workbuddy',
              nativeGroupKey: 'workbuddy:agent:expert-a',
              providerSession
            }
          ]
        },
        roomV2: { findSessionLocation: vi.fn().mockResolvedValue(null) },
        nativeChat: { createSession },
        pty: { getForegroundProcess }
      }
    })
    await openManagedAgent({
      ...MANAGED_AGENT,
      system: 'workbuddy',
      tabId: null,
      nativeGroupKey: 'workbuddy:agent:expert-a',
      providerSession
    })
    // A named original thread keeps its session and opens without a terminal tab.
    expect(store.setAgentChatSession).toHaveBeenCalledWith(
      expect.objectContaining({ launchAgent: 'workbuddy', initialProviderSession: providerSession })
    )
    expect(store.setAgentChatSession.mock.calls[0]?.[0]).not.toHaveProperty('managedAgentId')
    expect(store.bindTerminalTabAgent).not.toHaveBeenCalled()
    expect(createSession).not.toHaveBeenCalled()
    expect(getForegroundProcess).not.toHaveBeenCalled()
    expect(mockLaunchAgentInNewTab).not.toHaveBeenCalled()
    expect(store.closeTab).not.toHaveBeenCalled()
  })

  it('does not reopen a named original Agent through another workspace when its owner disappears', async () => {
    const store = managedOpenStore()
    const createSession = vi.fn()
    mockGetAppState.mockReturnValue(store)
    vi.stubGlobal('window', { api: { nativeChat: { createSession } } })
    await openManagedAgent({
      ...MANAGED_AGENT,
      workspaceId: 'disconnected-owner',
      nativeGroupKey: 'ssh:peer:claude:original',
      providerSession: { key: 'session_id', id: 'original-session' }
    })
    expect(createSession).not.toHaveBeenCalled()
    expect(mockLaunchAgentInNewTab).not.toHaveBeenCalled()
    expect(store.bindTerminalTabAgent).not.toHaveBeenCalled()
  })

  it('keeps the Agent directory visible when opening cannot create a tab', async () => {
    const closeProjectExtension = vi.fn()
    const store = managedOpenStore(closeProjectExtension)
    store.tabsByWorktree = { 'wt-agent': [] }
    mockGetAppState.mockReturnValue(store)
    mockLaunchAgentInNewTab.mockReturnValue(null)
    vi.stubGlobal('window', { api: {} })

    await openManagedAgent({ ...MANAGED_AGENT, tabId: null })

    expect(mockLaunchAgentInNewTab).toHaveBeenCalledOnce()
    expect(closeProjectExtension).not.toHaveBeenCalled()
  })
})

describe('resolveReusableManagedAgentTab', () => {
  it('does not reuse a stale tab whose provider has exited', async () => {
    const isLive = vi.fn().mockResolvedValue(false)

    await expect(resolveReusableManagedAgentTab(EXISTING, 'claude', isLive)).resolves.toBeNull()
    expect(isLive).toHaveBeenCalledWith('claude', 'tab-agent')
  })

  it('reuses the existing tab only while the bound provider is live', async () => {
    const isLive = vi.fn().mockResolvedValue(true)

    await expect(resolveReusableManagedAgentTab(EXISTING, 'claude', isLive)).resolves.toBe(EXISTING)
  })
})

describe('managedAgentLaunchArgs', () => {
  it('uses the creation-only Codex sandbox without changing another system or native default', () => {
    expect(managedAgentLaunchArgs({ system: 'codex', codexSandboxMode: 'read-only' })).toBe(
      '--sandbox read-only --ask-for-approval on-request'
    )
    expect(managedAgentLaunchArgs({ system: 'codex' })).toBeUndefined()
    expect(managedAgentLaunchArgs({ system: 'claude' })).toBeUndefined()
  })
  it('does not inject a model argument into other providers', () => {
    expect(
      managedAgentLaunchArgs({ system: 'codex', launchModel: 'agent-gateway-auto' } as never)
    ).toBeUndefined()
  })
})

describe('ensureManagedAgentCreatedSession', () => {
  const instance = {
    id: 'managed-agent-1',
    system: 'openclaw' as const,
    displayName: 'OpenClaw',
    workspaceId: 'wt-agent',
    workspacePath: '/workspace',
    createdAt: '2026-08-27T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: 'tab-agent'
  }

  beforeEach(() => {
    mockGetConnectionIdFromState.mockReturnValue(null)
    vi.stubGlobal('window', { api: {} })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('mints a Gateway session for a local OpenClaw Agent without a durable key', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: 'agent:main:created-1',
      providerSession: { key: 'session_id', id: 'agent:main:created-1' }
    })
    vi.stubGlobal('window', {
      api: {
        nativeChat: { createSession },
        managedAgents: { list: vi.fn(), upsert: vi.fn(), update: vi.fn() }
      }
    })

    const result = await ensureManagedAgentCreatedSession(instance, 'wt-agent', 'tab-agent')
    expect(createSession).toHaveBeenCalledWith({
      agent: 'openclaw',
      managedAgentId: 'managed-agent-1',
      cwd: '/workspace'
    })
    expect(result.createFailed).toBe(false)
    expect(result.instance.providerSession?.id).toBe('agent:main:created-1')
  })

  it('binds a discovered OpenClaw profile instead of silently routing it to main', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: 'agent:jace:studio-managed-agent-1',
      providerSession: { key: 'session_id', id: 'agent:jace:studio-managed-agent-1' }
    })
    vi.stubGlobal('window', { api: { nativeChat: { createSession } } })

    const result = await ensureManagedAgentCreatedSession(
      { ...instance, openClawAgentId: 'jace' },
      'wt-agent',
      'tab-agent'
    )

    expect(createSession).toHaveBeenCalledWith({
      agent: 'openclaw',
      managedAgentId: 'managed-agent-1',
      agentInstanceId: 'jace',
      cwd: '/workspace'
    })
    expect(result.instance.providerSession?.id).toBe('agent:jace:studio-managed-agent-1')
  })

  it('uses the same default workspace directory when minting an unbound Grok session', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: 'grok-session-1',
      providerSession: { key: 'session_id', id: 'grok-session-1' }
    })
    const state = managedOpenStore()
    mockGetAppState.mockReturnValue({
      ...state,
      settings: { ...state.settings, workspaceDir: '/default/workspaces' }
    })
    vi.stubGlobal('window', {
      api: {
        nativeChat: { createSession },
        managedAgents: { list: vi.fn(), upsert: vi.fn(), update: vi.fn() }
      }
    })

    await ensureManagedAgentCreatedSession(
      { ...instance, system: 'grok', workspacePath: null },
      'wt-agent',
      'tab-agent'
    )
    expect(createSession).toHaveBeenCalledWith({
      agent: 'grok',
      managedAgentId: 'managed-agent-1',
      cwd: '/default/workspaces'
    })
  })

  it('keeps the Studio identity retryable when create fails', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: false,
      error: 'OpenClaw session persist failed: managed agent not found'
    })
    vi.stubGlobal('window', {
      api: {
        nativeChat: { createSession },
        managedAgents: { list: vi.fn(), upsert: vi.fn(), update: vi.fn() }
      }
    })

    const result = await ensureManagedAgentCreatedSession(instance, 'wt-agent', 'tab-agent')
    expect(result.createFailed).toBe(true)
    expect(result.instance.providerSession).toBeUndefined()
  })

  it('does not mint again when a durable Gateway key already exists', async () => {
    const createSession = vi.fn()
    vi.stubGlobal('window', {
      api: { nativeChat: { createSession } }
    })
    const result = await ensureManagedAgentCreatedSession(
      {
        ...instance,
        providerSession: { key: 'session_id', id: 'agent:main:existing' }
      },
      'wt-agent',
      'tab-agent'
    )
    expect(createSession).not.toHaveBeenCalled()
    expect(result.createFailed).toBe(false)
    expect(result.instance.providerSession?.id).toBe('agent:main:existing')
  })

  it('retries WorkBuddy App indexing on reopen even when its SDK ID is already durable', async () => {
    const providerSession = { key: 'session_id' as const, id: 'workbuddy-sdk-existing' }
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: providerSession.id,
      providerSession
    })
    vi.stubGlobal('window', { api: { nativeChat: { createSession } } })
    const result = await ensureManagedAgentCreatedSession(
      { ...instance, system: 'workbuddy', providerSession },
      'wt-agent',
      'tab-agent'
    )
    expect(createSession).toHaveBeenCalledWith({
      agent: 'workbuddy',
      managedAgentId: instance.id,
      cwd: '/workspace'
    })
    expect(result.instance.providerSession).toEqual(providerSession)
    expect(result.createFailed).toBe(false)
  })

  it('does not mint locally while the worktree connection owner is unresolved', async () => {
    mockGetConnectionIdFromState.mockReturnValue(undefined)
    const createSession = vi.fn()
    vi.stubGlobal('window', {
      api: { nativeChat: { createSession } }
    })

    const result = await ensureManagedAgentCreatedSession(instance, 'wt-agent', 'tab-agent')
    expect(createSession).not.toHaveBeenCalled()
    expect(result.createFailed).toBe(false)
    expect(result.instance.providerSession).toBeUndefined()
  })

  it('does not mint on a remote-owned worktree', async () => {
    mockGetConnectionIdFromState.mockReturnValue('ssh-host-1')
    const createSession = vi.fn()
    vi.stubGlobal('window', {
      api: { nativeChat: { createSession } }
    })

    const result = await ensureManagedAgentCreatedSession(instance, 'wt-agent', 'tab-agent')
    expect(createSession).not.toHaveBeenCalled()
    expect(result.createFailed).toBe(false)
    expect(result.instance.providerSession).toBeUndefined()
  })

  it('creates and binds a local Codex provider thread instead of waiting for TUI discovery', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: 'codex-thread-created',
      providerSession: { key: 'session_id', id: 'codex-thread-created' }
    })
    vi.stubGlobal('window', {
      api: {
        nativeChat: { createSession },
        managedAgents: { list: vi.fn(), upsert: vi.fn(), update: vi.fn() }
      }
    })
    const codex = { ...instance, system: 'codex' as const, displayName: 'Codex' }

    const result = await ensureManagedAgentCreatedSession(codex, 'wt-agent', 'tab-agent')

    expect(createSession).toHaveBeenCalledWith({
      agent: 'codex',
      managedAgentId: 'managed-agent-1',
      cwd: '/workspace'
    })
    expect(result.instance.providerSession?.id).toBe('codex-thread-created')
    expect(result.createFailed).toBe(false)
  })

  it('rechecks a pending Codex thread instead of trusting its stored id after restart', async () => {
    const createSession = vi.fn().mockResolvedValue({
      ok: true,
      sessionId: 'codex-thread-rebound',
      providerSession: { key: 'session_id', id: 'codex-thread-rebound' }
    })
    vi.stubGlobal('window', { api: { nativeChat: { createSession } } })
    const codex = {
      ...instance,
      system: 'codex' as const,
      providerSession: { key: 'session_id' as const, id: 'codex-thread-empty' },
      providerSessionLifecycle: 'pending_first_turn' as const
    }

    const result = await ensureManagedAgentCreatedSession(codex, 'wt-agent', 'tab-agent')

    expect(createSession).toHaveBeenCalledOnce()
    expect(result.instance.providerSession?.id).toBe('codex-thread-rebound')
  })
})
