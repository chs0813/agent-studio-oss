import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedSessionEntry } from './types'
import {
  agentSessionArchiveKey,
  isAgentSessionArchived,
  clearLegacyArchivedAgentSessions,
  loadLegacyArchivedAgentSessions
} from './agent-session-archive'

function session(
  executionHostId: NonNullable<UnifiedSessionEntry['executionHostId']>
): UnifiedSessionEntry {
  return {
    id: `row-${executionHostId}`,
    source: 'aiVault',
    executionHostId,
    system: 'claude',
    sessionId: 'same-provider-id',
    runId: null,
    title: 'Session',
    cwd: null,
    branch: null,
    model: null,
    createdAt: null,
    modifiedAt: null,
    messageCount: 1,
    totalTokens: 0,
    resumability: 'readonly',
    running: false,
    canResume: false,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null,
    resume: null
  }
}

describe('agent session archive', () => {
  it('keeps native archive state separate from local hiding and visible live execution', () => {
    const archived: UnifiedSessionEntry = {
      ...session('ssh:alpha'),
      system: 'codex',
      resume: {
        agent: 'codex',
        sessionId: 'same-provider-id',
        messageCount: 1,
        cwd: '/repo',
        codexHome: '/home/ada/.codex',
        executionHostId: 'ssh:alpha',
        filePath: '/home/ada/.codex/archived_sessions/rollout.jsonl',
        resumeCommand: 'codex resume',
        providerArchived: true
      }
    }
    expect(isAgentSessionArchived(archived, new Set())).toBe(true)
    expect(isAgentSessionArchived({ ...archived, running: true }, new Set())).toBe(false)
    expect(isAgentSessionArchived({ ...archived, resume: null }, new Set())).toBe(false)
    const localHidden = new Set([agentSessionArchiveKey(archived)])
    expect(isAgentSessionArchived({ ...archived, running: true }, localHidden)).toBe(true)
    expect(archived.resume?.providerArchived).toBe(true)
  })
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key)
      }
    })
  })

  it('preserves the legacy local key and isolates identical provider ids by remote host', () => {
    expect(agentSessionArchiveKey(session('local'))).toBe('claude:same-provider-id')
    expect(agentSessionArchiveKey(session('ssh:alpha'))).toBe('claude:ssh:alpha:same-provider-id')
    expect(agentSessionArchiveKey(session('ssh:beta'))).toBe('claude:ssh:beta:same-provider-id')
  })

  it('reads the legacy browser-storage archive once so it can move to the main process', () => {
    const keys = ['claude:same-provider-id', 'claude:ssh:alpha:same-provider-id']
    window.localStorage.setItem('orca.agent-session-archive.v1', JSON.stringify(keys))

    expect(loadLegacyArchivedAgentSessions()).toEqual(keys)
    clearLegacyArchivedAgentSessions()
    expect(loadLegacyArchivedAgentSessions()).toEqual([])
  })
})
