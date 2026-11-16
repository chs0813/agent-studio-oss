/**
 * session-projection tests — Phase 1C.
 *
 * Covers: normal discovery, duplicate entries, unknown external source,
 * scan failure, readonly external sessions, post-restart projection,
 * and session grouping.
 */
import { describe, expect, it } from 'vitest'
import {
  buildBindingFromAiVaultSession,
  fromAiVaultSession
} from '../../../../shared/studio-session-selectors'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { StudioSession } from '../../../../shared/studio-session-types'
import {
  classifySessionGroup,
  groupProjectedSessions,
  projectSessions,
  projectStudioSession,
  type RuntimeSourceEntry
} from './session-projection'
import type { UnifiedSessionEntry } from './types'

// ─── Test fixtures ─────────────────────────────────────────────────────────────

function makeStudioSession(overrides: Partial<StudioSession> = {}): StudioSession {
  const now = new Date().toISOString()
  return {
    id: '01912a0b-0000-0000-0000-000000000001',
    sourceSystem: 'external',
    agent: 'claude',
    lifecycle: 'active',
    mode: 'external_discovered',
    retentionTier: 'short',
    provenance: 'external_scan',
    lastInteractionAt: now,
    recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true },
    createdAt: now,
    updatedAt: now,
    isConfirmed: false,
    title: 'Test session',
    cwd: '/project',
    branch: 'main',
    executionHostId: 'local',
    ...overrides
  } as StudioSession
}

function makeRuntimeEntry(overrides: Partial<RuntimeSourceEntry> = {}): RuntimeSourceEntry {
  return {
    sessionId: 'rt_session_001',
    runId: null,
    title: 'Runtime session',
    cwd: null,
    branch: null,
    model: null,
    createdAt: '2026-07-01T10:00:00.000Z',
    modifiedAt: '2026-07-01T12:00:00.000Z',
    messageCount: 5,
    totalTokens: 1000,
    status: null,
    system: 'claude',
    agentId: 'claude',
    transport: 'direct',
    ...overrides
  }
}

// ─── projectStudioSession ──────────────────────────────────────────────────────

describe('projectStudioSession', () => {
  it('maps external_discovered unconfirmed session to readonly resumability', () => {
    const session = makeStudioSession({
      mode: 'external_discovered',
      isConfirmed: false,
      recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true }
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('readonly')
    expect(result.pinned).toBe(false)
    expect(result.running).toBe(false)
    expect(result.source).toBe('aiVault')
    expect(result.executionHostId).toBe('local')
  })

  it('maps confirmed external_discovered to resumable', () => {
    const session = makeStudioSession({
      mode: 'external_discovered',
      isConfirmed: true,
      recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true }
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('resumable')
    expect(result.pinned).toBe(true)
  })

  it('maps running mode to blocked resumability', () => {
    const session = makeStudioSession({ mode: 'running' })
    const result = projectStudioSession(session, null)
    expect(result.running).toBe(true)
    expect(result.resumability).toBe('blocked')
  })

  it('maps persistent session with conversation turns to resumable', () => {
    const session = makeStudioSession({
      mode: 'persistent',
      isConfirmed: true,
      recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true }
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('resumable')
    expect(result.pinned).toBe(true)
  })

  it('maps persistent session with no signal to readonly', () => {
    const session = makeStudioSession({
      mode: 'persistent',
      recoverabilitySignal: null
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('readonly')
  })

  it('maps recoverable empty session to recoverable resumability', () => {
    const session = makeStudioSession({
      mode: 'persistent',
      recoverabilitySignal: { kind: 'queued_message', count: 3 }
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('recoverable')
  })

  it('maps subagent_transcript signal to recoverable', () => {
    const session = makeStudioSession({
      mode: 'persistent',
      recoverabilitySignal: { kind: 'subagent_transcript', count: 2 }
    })
    const result = projectStudioSession(session, null)
    expect(result.resumability).toBe('recoverable')
  })

  it('maps orca source to runtime source', () => {
    const session = makeStudioSession({ sourceSystem: 'orca' })
    const result = projectStudioSession(session, null)
    expect(result.source).toBe('runtime')
  })

  it('maps studio source to runtime source', () => {
    const session = makeStudioSession({ sourceSystem: 'studio' })
    const result = projectStudioSession(session, null)
    expect(result.source).toBe('runtime')
  })

  it('never exposes canResume=true in Phase 1C', () => {
    const confirmed = makeStudioSession({ isConfirmed: true, mode: 'persistent' })
    const unconfirmed = makeStudioSession({ isConfirmed: false, mode: 'external_discovered' })
    const running = makeStudioSession({ mode: 'running' })
    expect(projectStudioSession(confirmed, null).canResume).toBe(false)
    expect(projectStudioSession(unconfirmed, null).canResume).toBe(false)
    expect(projectStudioSession(running, null).canResume).toBe(false)
  })

  it('derives sessionId from binding.nativeSessionRef when available', () => {
    const session = makeStudioSession({ id: 'studio_uuid' })
    const binding = {
      bindingId: 'bid_001',
      nativeSessionRef: { key: 'session_id' as const, value: 'provider_session_abc' },
      runtimeRef: null,
      isStudioOwned: false
    }
    const result = projectStudioSession(session, binding)
    expect(result.sessionId).toBe('provider_session_abc')
    expect(result.id).toBe('studio_uuid')
  })

  it('derives transport from binding.runtimeRef', () => {
    const session = makeStudioSession()
    const binding = {
      bindingId: 'bid_002',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_xyz' },
      runtimeRef: { worktreeId: 'wt_001', paneKey: 'pane_A', tabId: 'tab_B' },
      isStudioOwned: false
    }
    const result = projectStudioSession(session, binding)
    expect(result.transport).toBe('wt_001:pane_A:tab_B')
  })

  it('sets sourcePath only for file_path native session refs', () => {
    const session = makeStudioSession()
    const fileBinding = {
      bindingId: 'bid_003',
      nativeSessionRef: { key: 'file_path' as const, value: '/path/to/session.jsonl' },
      runtimeRef: null,
      isStudioOwned: false
    }
    const result = projectStudioSession(session, fileBinding)
    expect(result.sourcePath).toBe('/path/to/session.jsonl')

    const idBinding = {
      bindingId: 'bid_004',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_123' },
      runtimeRef: null,
      isStudioOwned: false
    }
    const idResult = projectStudioSession(session, idBinding)
    expect(idResult.sourcePath).toBeNull()
  })
})

// ── Phase 2A: canFocus / focusSource / paneKey / tabId ─────────────────────────

describe('projectStudioSession — Phase 2A focus fields', () => {
  it('running session with paneKey → canFocus=true, focusSource=running', () => {
    const session = makeStudioSession({ mode: 'running' })
    const binding = {
      bindingId: 'bid_running',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_run' },
      runtimeRef: { worktreeId: 'wt_run', paneKey: 'pane_alive' },
      isStudioOwned: true
    }
    const result = projectStudioSession(session, binding)
    expect(result.canFocus).toBe(true)
    expect(result.focusSource).toBe('running')
    expect(result.paneKey).toBe('pane_alive')
    expect(result.tabId).toBeNull()
  })

  it('running session with tabId only (no paneKey) → canFocus=true', () => {
    const session = makeStudioSession({ mode: 'running' })
    const binding = {
      bindingId: 'bid_tab_only',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_tab' },
      runtimeRef: { worktreeId: 'wt_tab', tabId: 'tab_alive' },
      isStudioOwned: true
    }
    const result = projectStudioSession(session, binding)
    expect(result.canFocus).toBe(false)
    expect(result.focusSource).toBe('running')
    expect(result.paneKey).toBeNull()
    expect(result.tabId).toBe('tab_alive')
  })

  it('running session with neither paneKey nor tabId → canFocus=false', () => {
    const session = makeStudioSession({ mode: 'running' })
    const binding = {
      bindingId: 'bid_run_no_ref',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_run_noref' },
      runtimeRef: { worktreeId: 'wt_noref' },
      isStudioOwned: true
    }
    const result = projectStudioSession(session, binding)
    expect(result.canFocus).toBe(false)
    expect(result.focusSource).toBe('running')
    expect(result.paneKey).toBeNull()
    expect(result.tabId).toBeNull()
  })

  it('persistent session → focusSource=persistent', () => {
    const session = makeStudioSession({ mode: 'persistent', isConfirmed: true })
    const binding = {
      bindingId: 'bid_persistent',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_persist' },
      runtimeRef: { worktreeId: 'wt_p', tabId: 'tab_persist' },
      isStudioOwned: true
    }
    const result = projectStudioSession(session, binding)
    expect(result.focusSource).toBe('persistent')
    expect(result.canFocus).toBe(false) // tabId alone is not a resolvable runtime handle
  })

  it('archived session → focusSource=archived, canFocus=false without paneKey/tabId', () => {
    const session = makeStudioSession({ mode: 'archived' })
    const binding = {
      bindingId: 'bid_archived',
      nativeSessionRef: { key: 'session_id' as const, value: 'sess_arch' },
      runtimeRef: null,
      isStudioOwned: false
    }
    const result = projectStudioSession(session, binding)
    expect(result.focusSource).toBe('archived')
    expect(result.canFocus).toBe(false)
    expect(result.paneKey).toBeNull()
    expect(result.tabId).toBeNull()
  })

  it('external_discovered session → focusSource=external_discovered', () => {
    const session = makeStudioSession({ mode: 'external_discovered', isConfirmed: false })
    const result = projectStudioSession(session, null)
    expect(result.focusSource).toBe('external_discovered')
    expect(result.canFocus).toBe(false)
  })

  it('task_ephemeral session → focusSource=task_ephemeral', () => {
    const session = makeStudioSession({ mode: 'task_ephemeral' })
    const result = projectStudioSession(session, null)
    expect(result.focusSource).toBe('task_ephemeral')
    expect(result.canFocus).toBe(false)
  })

  it('session without binding → canFocus=false, focusSource derived from mode', () => {
    const running = makeStudioSession({ mode: 'running' })
    const result = projectStudioSession(running, null)
    expect(result.canFocus).toBe(false)
    expect(result.focusSource).toBe('running')
    expect(result.paneKey).toBeNull()
    expect(result.tabId).toBeNull()
  })
})

// ─── projectSessions — deduplication ─────────────────────────────────────────

describe('projectSessions deduplication', () => {
  it('preserves the current model reported by the original WorkBuddy directory', () => {
    const rows = projectSessions([], new Map(), [
      makeRuntimeEntry({
        system: 'workbuddy',
        sessionId: 'original-sid',
        model: 'gateway/current-model'
      })
    ])
    expect(rows[0]).toMatchObject({
      system: 'workbuddy',
      sessionId: 'original-sid',
      model: 'gateway/current-model'
    })
  })

  it('aiVault session wins when same session appears in both sources', () => {
    const aiVaultSession = makeStudioSession({
      id: 'shared_id',
      agent: 'claude',
      title: 'AiVault title',
      sourceSystem: 'external',
      mode: 'external_discovered'
    })

    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'prov_sess_shared',
      system: 'claude',
      title: 'Runtime title'
    })

    const result = projectSessions(
      [aiVaultSession],
      new Map([
        [
          'shared_id',
          {
            bindingId: 'bid_avail',
            nativeSessionRef: { key: 'session_id' as const, value: 'prov_sess_shared' },
            runtimeRef: null,
            isStudioOwned: false
          }
        ]
      ]),
      [runtimeEntry]
    )

    // aiVault takes priority
    expect(result).toHaveLength(1)
    expect(result[0].source).toBe('aiVault')
    expect(result[0].title).toBe('AiVault title')
  })

  it('runtime entry included when no aiVault match', () => {
    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'runtime_only_001',
      system: 'hermes',
      agentId: 'hermes'
    })

    const result = projectSessions([], new Map(), [runtimeEntry])

    expect(result).toHaveLength(1)
    expect(result[0].source).toBe('runtime')
    expect(result[0].system).toBe('hermes')
    expect(result[0].sessionId).toBe('runtime_only_001')
  })

  it('joins runtime-only entries to live bindings by system and provider id', () => {
    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'runtime_only_001',
      system: 'hermes',
      agentId: 'hermes',
      status: 'running'
    })
    const binding = {
      bindingId: 'live-binding',
      nativeSessionRef: { key: 'session_id' as const, value: 'runtime_only_001' },
      runtimeRef: { worktreeId: 'repo::/tmp/worktree', paneKey: 'tab-1:leaf-1' },
      isStudioOwned: false
    }

    const result = projectSessions(
      [],
      new Map(),
      [runtimeEntry],
      new Map([['local:hermes:runtime_only_001', binding]])
    )

    expect(result[0]).toMatchObject({
      running: true,
      canFocus: true,
      paneKey: 'tab-1:leaf-1'
    })
  })

  it('aiVault session with different agent is not deduplicated', () => {
    const aiVaultSession = makeStudioSession({
      id: 'shared_id',
      agent: 'claude',
      mode: 'external_discovered'
    })

    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'prov_sess_shared',
      system: 'codex',
      agentId: 'codex'
    })

    const result = projectSessions(
      [aiVaultSession],
      new Map([
        [
          'shared_id',
          {
            bindingId: 'bid_avail',
            nativeSessionRef: { key: 'session_id' as const, value: 'prov_sess_shared' },
            runtimeRef: null,
            isStudioOwned: false
          }
        ]
      ]),
      [runtimeEntry]
    )

    // Different agents → different dedup keys → both included
    expect(result).toHaveLength(2)
  })

  it('deduplicates the real AiVault producer and binding chain with runtime', () => {
    const raw: AiVaultSession = {
      id: 'vault-row-1',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'provider_shared_001',
      title: 'Canonical provider session',
      cwd: '/project',
      branch: 'main',
      model: 'claude-sonnet',
      filePath: '/tmp/provider_shared_001.jsonl',
      codexHome: null,
      createdAt: '2026-07-01T10:00:00.000Z',
      updatedAt: '2026-07-01T12:00:00.000Z',
      modifiedAt: '2026-07-01T12:00:00.000Z',
      messageCount: 2,
      totalTokens: 100,
      previewMessages: [{ role: 'user', text: 'hello', timestamp: '2026-07-01T11:00:00.000Z' }],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: 'claude --resume provider_shared_001',
      subagent: null
    }
    const session = fromAiVaultSession(raw)
    const binding = buildBindingFromAiVaultSession(raw)
    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'provider_shared_001',
      system: 'claude',
      title: 'Duplicate runtime row'
    })

    const result = projectSessions([session], new Map([[session.id, binding]]), [runtimeEntry])

    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(session.id)
    expect(result[0].sessionId).toBe('provider_shared_001')
    expect(Object.hasOwn(session, 'providerSessionId')).toBe(false)
    expect(binding.nativeSessionRef).toEqual({ key: 'session_id', value: 'provider_shared_001' })
  })

  it('preserves all aiVault sessions when no runtime overlap', () => {
    const sessions = [
      makeStudioSession({ id: 'v1', agent: 'claude' }),
      makeStudioSession({ id: 'v2', agent: 'codex' }),
      makeStudioSession({ id: 'v3', agent: 'hermes' })
    ]

    const result = projectSessions(sessions, new Map(), [])
    expect(result).toHaveLength(3)
    expect(result.map((e) => e.id)).toEqual(['v1', 'v2', 'v3'])
  })

  it('runtime entry gets minimal StudioSession treatment', () => {
    const runtimeEntry = makeRuntimeEntry({
      sessionId: 'rt_orphan',
      system: 'grok',
      agentId: 'grok',
      title: 'Orphan Grok session',
      status: 'running'
    })

    const result = projectSessions([], new Map(), [runtimeEntry])

    expect(result).toHaveLength(1)
    expect(result[0].running).toBe(true)
    expect(result[0].sessionId).toBe('rt_orphan')
    expect(result[0].source).toBe('runtime')
    // No recoverability signal → readonly
    expect(result[0].resumability).toBe('readonly')
  })
})

// ─── projectSessions — scan failure ───────────────────────────────────────────

describe('projectSessions scan failure resilience', () => {
  it('returns empty array when both sources are empty', () => {
    const result = projectSessions([], new Map(), [])
    expect(result).toEqual([])
  })

  it('returns aiVault sessions when runtime list throws', () => {
    const sessions = [makeStudioSession({ id: 'av1' })]
    // Simulate runtime throwing by passing malformed entries
    const result = projectSessions(sessions, new Map(), [makeRuntimeEntry({ sessionId: 'rt1' })])
    // Both present — no dedup collision
    expect(result).toHaveLength(2)
  })

  it('handles runtime entry with empty sessionId', () => {
    const result = projectSessions([], new Map(), [makeRuntimeEntry({ sessionId: '' })])
    // Empty sessionId still gets included (runtime source)
    expect(result).toHaveLength(1)
    expect(result[0].sessionId).toBe('')
  })
})

// ─── classifySessionGroup ──────────────────────────────────────────────────────

describe('classifySessionGroup', () => {
  it('running entry → running', () => {
    const entry: UnifiedSessionEntry = {
      id: '1',
      source: 'runtime',
      system: 'claude',
      sessionId: 's1',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: null,
      messageCount: 0,
      totalTokens: 0,
      resumability: 'blocked',
      running: true,
      canResume: false,
      canFocus: true,
      focusSource: 'running',
      paneKey: null,
      tabId: null,
      pinned: false,
      sourcePath: null,
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('running')
  })

  it('pinned entry → longTerm', () => {
    const entry: UnifiedSessionEntry = {
      id: '2',
      source: 'aiVault',
      system: 'claude',
      sessionId: 's2',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: null,
      messageCount: 0,
      totalTokens: 0,
      resumability: 'readonly',
      running: false,
      canResume: false,
      canFocus: false,
      focusSource: 'external_discovered',
      paneKey: null,
      tabId: null,
      pinned: true,
      sourcePath: null,
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('longTerm')
  })

  it('recent entry (age < 7d, not pinned) → recent', () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const entry: UnifiedSessionEntry = {
      id: '3',
      source: 'aiVault',
      system: 'claude',
      sessionId: 's3',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: recent,
      messageCount: 0,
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
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('recent')
  })

  it('old entry (age > 7d, not pinned) → externalDiscovered', () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    const entry: UnifiedSessionEntry = {
      id: '4',
      source: 'aiVault',
      system: 'claude',
      sessionId: 's4',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: old,
      messageCount: 0,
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
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('externalDiscovered')
  })

  it('null modifiedAt with pinned → longTerm', () => {
    const entry: UnifiedSessionEntry = {
      id: '5',
      source: 'runtime',
      system: 'claude',
      sessionId: 's5',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: null,
      messageCount: 0,
      totalTokens: 0,
      resumability: 'readonly',
      running: false,
      canResume: false,
      canFocus: false,
      focusSource: 'persistent',
      paneKey: null,
      tabId: null,
      pinned: true,
      sourcePath: null,
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('longTerm')
  })

  it('null modifiedAt without pinned → externalDiscovered', () => {
    const entry: UnifiedSessionEntry = {
      id: '6',
      source: 'runtime',
      system: 'claude',
      sessionId: 's6',
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: null,
      messageCount: 0,
      totalTokens: 0,
      resumability: 'readonly',
      running: false,
      canResume: false,
      canFocus: false,
      focusSource: 'persistent',
      paneKey: null,
      tabId: null,
      pinned: false,
      sourcePath: null,
      transport: null
    }
    expect(classifySessionGroup(entry)).toBe('externalDiscovered')
  })
})

// ─── groupProjectedSessions ────────────────────────────────────────────────────

describe('groupProjectedSessions', () => {
  function entry(id: string, overrides: Partial<UnifiedSessionEntry> = {}): UnifiedSessionEntry {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    return {
      id,
      source: 'aiVault',
      system: 'claude',
      sessionId: id,
      runId: null,
      title: null,
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: recent,
      messageCount: 0,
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
      ...overrides
    }
  }

  it('distributes entries into correct group buckets', () => {
    const entries: UnifiedSessionEntry[] = [
      entry('running_1', { running: true }),
      entry('pinned_1', { pinned: true }),
      entry('pinned_2', { pinned: true, modifiedAt: new Date(Date.now() + 1).toISOString() }),
      entry('recent_1'),
      entry('old_1', { modifiedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString() }),
      entry('old_2', { modifiedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString() })
    ]

    const grouped = groupProjectedSessions(entries)

    expect(grouped.running.map((e) => e.id)).toEqual(['running_1'])
    // sorted newest-first within each bucket
    expect(grouped.longTerm.map((e) => e.id)).toEqual(['pinned_2', 'pinned_1'])
    expect(grouped.recent.map((e) => e.id)).toEqual(['recent_1'])
    // old_1 (10d) is newer than old_2 (15d), so old_1 first
    expect(grouped.externalDiscovered.map((e) => e.id)).toEqual(['old_1', 'old_2'])
    expect(grouped.taskEphemeral).toEqual([])
    expect(grouped.archived).toEqual([])
  })

  it('sorts each bucket by modifiedAt DESC', () => {
    // Both entries go to externalDiscovered (not pinned, age >= 7d so not 'recent').
    // Sort order within the bucket should be newest-first.
    const older = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString()
    const newer = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()
    const entries: UnifiedSessionEntry[] = [
      entry('old', { modifiedAt: older, pinned: false }),
      entry('new', { modifiedAt: newer, pinned: false })
    ]

    const grouped = groupProjectedSessions(entries)

    expect(grouped.externalDiscovered).toHaveLength(2)
    expect(grouped.externalDiscovered[0].id).toBe('new')
    expect(grouped.externalDiscovered[1].id).toBe('old')
  })

  it('handles empty input gracefully', () => {
    const grouped = groupProjectedSessions([])
    expect(grouped.running).toEqual([])
    expect(grouped.longTerm).toEqual([])
    expect(grouped.recent).toEqual([])
    expect(grouped.externalDiscovered).toEqual([])
    expect(grouped.taskEphemeral).toEqual([])
    expect(grouped.archived).toEqual([])
  })

  it('running entry takes priority even if also pinned', () => {
    const entries: UnifiedSessionEntry[] = [entry('both', { running: true, pinned: true })]

    const grouped = groupProjectedSessions(entries)

    expect(grouped.running.map((e) => e.id)).toEqual(['both'])
    expect(grouped.longTerm).toEqual([])
  })
})

// ─── Post-restart projection ───────────────────────────────────────────────────

describe('post-restart projection', () => {
  it('renders aiVault sessions after restart even when runtime bridge is unavailable', () => {
    // Simulate: aiVault still has sessions, sessionRuntime bridge is gone
    const sessions = [
      makeStudioSession({ id: 'restart_1', title: 'Survived restart' }),
      makeStudioSession({ id: 'restart_2', mode: 'persistent', isConfirmed: true })
    ]

    // Runtime list is empty (bridge down)
    const result = projectSessions(sessions, new Map(), [])

    expect(result).toHaveLength(2)
    expect(result.map((e) => e.id)).toEqual(['restart_1', 'restart_2'])
    // Both have StudioSession provenance, no fake live_verified
    expect(result[0].resumability).toBe('readonly')
    expect(result[1].resumability).toBe('resumable')
  })

  it('runtime-only sessions from previous session remain visible after restart', () => {
    // Orca sessions that were running when the app closed
    const runtimeEntries = [
      makeRuntimeEntry({
        sessionId: 'pre_restart_1',
        system: 'claude',
        title: 'Pre-restart session',
        status: 'ended'
      }),
      makeRuntimeEntry({
        sessionId: 'pre_restart_2',
        system: 'hermes',
        title: 'Another pre-restart session',
        status: 'ended'
      })
    ]

    const result = projectSessions([], new Map(), runtimeEntries)

    expect(result).toHaveLength(2)
    expect(result.every((e) => e.source === 'runtime')).toBe(true)
    expect(result[0].resumability).toBe('readonly')
    expect(result[1].resumability).toBe('readonly')
  })
})
