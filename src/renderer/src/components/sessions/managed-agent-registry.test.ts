import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createManagedAgentInstance,
  bindManagedAgentProviderSession,
  managedAgentWorktreeName,
  managedAgentProviderSessionChanged,
  managedAgentIdForProviderSession,
  managedAgentIdForStatus,
  providerSessionForManagedAgentState,
  hydrateManagedAgentInstances,
  readManagedAgentInstances,
  updateManagedAgentInstance,
  upsertManagedAgentInstance
} from './managed-agent-registry'

describe('managed agent registry', () => {
  beforeEach(async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      },
      dispatchEvent: vi.fn()
    })
    vi.stubGlobal('crypto', { randomUUID: () => 'test-id' })
    await hydrateManagedAgentInstances()
  })

  it('persists a named agent identity without credentials', async () => {
    const instance = createManagedAgentInstance({
      system: 'hermes',
      displayName: '交易员',
      workspaceId: 'floating-terminal',
      workspacePath: null
    })
    await upsertManagedAgentInstance(instance)

    expect(readManagedAgentInstances()).toEqual([instance])
    expect(JSON.stringify(readManagedAgentInstances())).not.toContain('key')
  })

  it('retains the selected OpenClaw profile across registry hydration', async () => {
    const instance = {
      ...createManagedAgentInstance({
        system: 'openclaw',
        displayName: 'OpenClaw · jace',
        workspaceId: 'floating-terminal',
        workspacePath: null
      }),
      openClawAgentId: 'jace'
    }
    await upsertManagedAgentInstance(instance)
    await hydrateManagedAgentInstances()

    expect(readManagedAgentInstances()).toEqual([instance])
  })

  it('updates the runtime binding without creating a second identity', async () => {
    const instance = createManagedAgentInstance({
      system: 'codex',
      displayName: '代码助手',
      workspaceId: 'worktree-1',
      workspacePath: '/repo'
    })
    await upsertManagedAgentInstance(instance)
    await updateManagedAgentInstance(instance.id, {
      tabId: 'tab-1',
      lastOpenedAt: '2026-07-21T00:00:00.000Z'
    })

    expect(readManagedAgentInstances()).toHaveLength(1)
    expect(readManagedAgentInstances()[0]).toMatchObject({ id: instance.id, tabId: 'tab-1' })
  })

  it('returns the persisted provider session so callers can safely reopen the same Agent', async () => {
    const instance = createManagedAgentInstance({
      system: 'codex',
      displayName: '代码助手',
      workspaceId: 'worktree-1',
      workspacePath: '/repo'
    })
    await upsertManagedAgentInstance(instance)

    const instances = await updateManagedAgentInstance(instance.id, {
      providerSession: {
        key: 'session_id',
        id: 'provider-session-1',
        transcriptPath: '/repo/.codex/sessions/1.jsonl'
      }
    })

    expect(instances).toHaveLength(1)
    expect(instances[0]).toMatchObject({
      id: instance.id,
      providerSession: { id: 'provider-session-1' }
    })
  })

  it('binds a newly discovered provider session back to the live managed tab', () => {
    const bind = vi.fn()
    bindManagedAgentProviderSession(
      {
        ...createManagedAgentInstance({
          system: 'grok',
          displayName: 'Grok Auto',
          workspaceId: 'floating-terminal',
          workspacePath: null
        }),
        tabId: 'tab-grok'
      },
      { key: 'session_id', id: 'grok-session-1' },
      bind
    )

    expect(bind).toHaveBeenCalledWith({
      tabId: 'tab-grok',
      agent: 'grok',
      managedAgentId: 'managed-agent-test-id',
      providerSession: { key: 'session_id', id: 'grok-session-1' }
    })
  })

  it('creates a stable git-safe worktree name without changing the display identity', () => {
    expect(managedAgentWorktreeName('  中文 代码助手  ', 36 ** 4)).toBe('agent-中文-代码助手-10000')
    expect(managedAgentWorktreeName('   ', 0)).toBe('agent-workspace-0')
  })

  it('captures the newest provider session for the managed tab only', () => {
    const session = { key: 'session_id' as const, id: 'provider-2', transcriptPath: '/tmp/2.jsonl' }
    const statuses = {
      'tab-1:old': {
        paneKey: 'tab-1:old',
        tabId: 'tab-1',
        agentType: 'claude',
        providerSession: { key: 'session_id' as const, id: 'provider-1' },
        updatedAt: 10
      },
      'tab-1:new': {
        paneKey: 'tab-1:new',
        tabId: 'tab-1',
        agentType: 'claude',
        providerSession: session,
        updatedAt: 20
      },
      'tab-2:other': {
        paneKey: 'tab-2:other',
        tabId: 'tab-2',
        agentType: 'claude',
        providerSession: { key: 'session_id' as const, id: 'wrong-tab' },
        updatedAt: 30
      }
    } as never

    expect(
      providerSessionForManagedAgentState({ system: 'claude', tabId: 'tab-1' }, statuses)
    ).toEqual(session)
    expect(managedAgentProviderSessionChanged(undefined, session)).toBe(true)
    expect(managedAgentProviderSessionChanged(session, { ...session })).toBe(false)
  })

  it('resolves live and historical evidence to the same managed identity', () => {
    const instance = {
      ...createManagedAgentInstance({
        system: 'claude',
        displayName: '主 Agent',
        workspaceId: 'worktree-1',
        workspacePath: '/repo'
      }),
      tabId: 'tab-1',
      providerSession: {
        key: 'session_id' as const,
        id: 'provider-1',
        transcriptPath: '/repo/1.jsonl'
      }
    }

    expect(
      managedAgentIdForStatus([instance], {
        agentType: 'claude',
        tabId: 'tab-1',
        paneKey: 'tab-1:leaf-1'
      })
    ).toBe(instance.id)
    expect(
      managedAgentIdForProviderSession([instance], 'claude', {
        id: 'provider-1',
        transcriptPath: '/repo/1.jsonl'
      })
    ).toBe(instance.id)
    expect(
      managedAgentIdForStatus([instance], {
        agentType: 'codex',
        tabId: 'tab-1',
        paneKey: 'tab-1:leaf-1'
      })
    ).toBeUndefined()
  })
})
