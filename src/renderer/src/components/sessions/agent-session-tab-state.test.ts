import { describe, expect, it, vi } from 'vitest'
import type { TerminalTab } from '../../../../shared/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'
import { resolveActiveAgentEntry, syncManagedAgentTabNames } from './agent-session-tab-state'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

function entry(overrides: Partial<AgentInstanceEntry>): AgentInstanceEntry {
  return {
    id: 'codex:agent:/repo',
    system: 'codex',
    title: 'Codex · repo',
    status: 'history',
    running: false,
    canOpen: true,
    focusEntry: null,
    historyEntry: null,
    sessions: [],
    sessionCount: 1,
    messageCount: 1,
    modifiedAt: null,
    cwd: '/repo',
    ...overrides
  }
}

function tab(overrides: Partial<TerminalTab>): TerminalTab {
  return {
    id: 'tab-codex',
    ptyId: null,
    worktreeId: 'workspace',
    title: 'Codex',
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1,
    ...overrides
  }
}

function sessionEntry(sessionId: string): UnifiedSessionEntry {
  return {
    id: sessionId,
    source: 'aiVault',
    system: 'claude',
    sessionId,
    runId: null,
    title: null,
    cwd: '/repo',
    branch: null,
    model: null,
    createdAt: null,
    modifiedAt: null,
    messageCount: 0,
    totalTokens: 0,
    resumability: 'resumable',
    running: false,
    canResume: true,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null,
    resume: {
      agent: 'claude',
      sessionId,
      messageCount: 0,
      cwd: '/repo',
      codexHome: null,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      resumeCommand: '',
      filePath: ''
    }
  }
}

describe('resolveActiveAgentEntry', () => {
  it('maps a managed right-side tab to the actual prefixed sidebar entry', () => {
    const managedEntry = entry({
      id: 'managed:managed-codex',
      managed: { id: 'managed-codex', system: 'codex' } as NonNullable<
        AgentInstanceEntry['managed']
      >
    })
    expect(
      resolveActiveAgentEntry({
        activeTabId: 'tab-codex',
        tabsByWorktree: {
          workspace: [tab({ managedAgentId: 'managed-codex' })]
        },
        entries: [managedEntry]
      })
    ).toBe(managedEntry)
  })

  it('maps a resumed provider tab back to its projected history entry', () => {
    const historyEntry = entry({
      historyEntry: {
        system: 'codex',
        sessionId: 'provider-session',
        resume: { sessionId: 'provider-session' }
      } as NonNullable<AgentInstanceEntry['historyEntry']>
    })
    expect(
      resolveActiveAgentEntry({
        activeTabId: 'tab-codex',
        tabsByWorktree: {
          workspace: [
            tab({
              launchAgent: 'codex',
              initialProviderSession: { key: 'session_id', id: 'provider-session' }
            })
          ]
        },
        entries: [historyEntry]
      })
    ).toBe(historyEntry)
  })

  it('maps an older retained conversation to its Agent even when it is not the representative history', () => {
    const olderSession = sessionEntry('older-session')
    const agent = entry({
      id: 'claude:agent:/repo',
      system: 'claude',
      sessions: [olderSession],
      historyEntry: sessionEntry('newer-session')
    })
    expect(
      resolveActiveAgentEntry({
        activeTabId: 'tab-claude',
        tabsByWorktree: {
          workspace: [
            tab({
              id: 'tab-claude',
              launchAgent: 'claude',
              initialProviderSession: { key: 'session_id', id: 'older-session' }
            })
          ]
        },
        entries: [agent]
      })
    ).toBe(agent)
  })

  it('does not select an Agent for an unrelated terminal', () => {
    expect(
      resolveActiveAgentEntry({
        activeTabId: 'terminal',
        tabsByWorktree: { workspace: [tab({ id: 'terminal' })] },
        entries: [entry({})]
      })
    ).toBeNull()
  })
})

it('synchronizes current Agent names to existing owned tabs without changing native identities', () => {
  const instance: ManagedAgentInstance = {
    id: 'managed-a',
    system: 'claude',
    displayName: 'Renamed',
    workspaceId: 'workspace',
    workspacePath: '/repo',
    createdAt: '',
    lastOpenedAt: null,
    tabId: 'owned',
    providerSession: { key: 'session_id', id: 'original-sid' }
  }
  const owned = tab({
    id: 'owned',
    managedAgentId: instance.id,
    launchAgent: 'claude',
    title: 'Original',
    initialProviderSession: instance.providerSession
  })
  const unchanged = structuredClone(owned)
  const alreadyCurrent = tab({ ...owned, id: 'current', customTitle: instance.displayName })
  const other = tab({ id: 'unowned', title: 'Personal thread' })
  const wrongSystem = tab({ ...owned, id: 'different-system', launchAgent: 'codex' })
  const update = vi.fn()
  syncManagedAgentTabNames(
    [instance],
    { workspace: [owned, alreadyCurrent, other, wrongSystem] },
    update
  )
  expect(update).toHaveBeenCalledExactlyOnceWith(owned.id, instance.displayName)
  expect(owned).toEqual(unchanged)
})
