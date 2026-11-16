import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'

const store = vi.hoisted(() => ({
  allWorktrees: vi.fn(),
  tabsByWorktree: {} as Record<string, { id: string; managedAgentId?: string }[]>,
  setActiveWorktree: vi.fn(),
  setActiveTab: vi.fn(),
  setActiveTabType: vi.fn(),
  setActiveView: vi.fn()
}))
const registry = vi.hoisted(() => ({ agents: [] as ManagedAgentInstance[] }))

vi.mock('@/store', () => ({ useAppStore: { getState: () => store } }))
vi.mock('../sessions/managed-agent-registry', () => ({
  readManagedAgentInstances: () => registry.agents
}))
vi.mock('../sessions/agent-session-directory-helpers', () => ({
  hasLiveAgentProcessForTab: vi.fn(),
  activateAgentChatSurface: vi.fn((state, target) => {
    state.setActiveWorktree(target.worktreeId)
    state.setActiveTab(target.tabId)
    state.setActiveTabType('terminal')
    state.setActiveView('terminal')
  })
}))

import {
  focusExistingWorkflowAgent,
  focusExistingWorkflowWorkspace
} from './workflow-evidence-navigation'

const agent = {
  id: 'agent-1',
  system: 'codex',
  displayName: 'Codex',
  workspaceId: 'workspace-1',
  workspacePath: '/workspace',
  createdAt: '2026-09-06T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: 'tab-1',
  providerSession: { key: 'session_id', id: 'session-1' }
} as ManagedAgentInstance
const executionSession = {
  provider: 'codex' as const,
  sessionId: 'session-1',
  nativeSessionRef: 'native-session-1'
}

describe('workflow evidence navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store.allWorktrees.mockReturnValue([{ id: 'workspace-1' }])
    store.tabsByWorktree = {
      'workspace-1': [{ id: 'tab-1', managedAgentId: 'agent-1' }]
    }
    registry.agents = [agent]
  })

  it('focuses only the exact existing live managed Agent tab', async () => {
    const isLive = vi.fn().mockResolvedValue(true)

    await expect(focusExistingWorkflowAgent(agent, executionSession, isLive)).resolves.toEqual({
      ok: true
    })
    expect(isLive).toHaveBeenCalledWith('codex', 'tab-1')
    expect(store.setActiveWorktree).toHaveBeenCalledWith('workspace-1')
    expect(store.setActiveTab).toHaveBeenCalledWith('tab-1')
    expect(store.setActiveView).toHaveBeenCalledWith('terminal')
  })

  it('does not create or retarget when the exact session is absent or no longer live', async () => {
    store.tabsByWorktree = {}
    await expect(focusExistingWorkflowAgent(agent, executionSession)).resolves.toEqual({
      ok: false,
      reason: 'session_not_open'
    })
    expect(store.setActiveTab).not.toHaveBeenCalled()

    store.tabsByWorktree = {
      'workspace-1': [{ id: 'tab-1', managedAgentId: 'agent-1' }]
    }
    await expect(
      focusExistingWorkflowAgent(agent, executionSession, vi.fn().mockResolvedValue(false))
    ).resolves.toEqual({ ok: false, reason: 'session_not_live' })
    expect(store.setActiveTab).not.toHaveBeenCalled()
  })

  it('rejects a rebound Agent before navigation', async () => {
    registry.agents = [
      { ...agent, providerSession: { key: 'session_id', id: 'replacement-session' } }
    ]

    await expect(
      focusExistingWorkflowAgent(agent, executionSession, vi.fn().mockResolvedValue(true))
    ).resolves.toEqual({ ok: false, reason: 'session_identity_mismatch' })
    expect(store.setActiveTab).not.toHaveBeenCalled()
  })

  it('rechecks the tab and provider binding after the live probe', async () => {
    const isLive = vi.fn().mockImplementation(async () => {
      registry.agents = [
        { ...agent, providerSession: { key: 'session_id', id: 'replacement-session' } }
      ]
      store.tabsByWorktree = {}
      return true
    })

    await expect(focusExistingWorkflowAgent(agent, executionSession, isLive)).resolves.toEqual({
      ok: false,
      reason: 'session_changed'
    })
    expect(store.setActiveTab).not.toHaveBeenCalled()
  })

  it('opens only an exact existing workspace id and otherwise leaves navigation unchanged', () => {
    expect(focusExistingWorkflowWorkspace('workspace-1')).toEqual({ ok: true })
    expect(store.setActiveWorktree).toHaveBeenCalledWith('workspace-1')

    vi.clearAllMocks()
    expect(focusExistingWorkflowWorkspace('deleted-workspace')).toEqual({
      ok: false,
      reason: 'workspace_unavailable'
    })
    expect(store.setActiveWorktree).not.toHaveBeenCalled()
  })
})
