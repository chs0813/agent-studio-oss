import { describe, expect, it } from 'vitest'
import {
  buildBindingFromAiVaultSession,
  buildBindingFromLiveAgentStatus,
  buildBindingFromOrcaSession,
  canArchive,
  canPromote,
  computeRecencyProjection,
  fromAiVaultSession,
  fromOrcaSleepingSession,
  groupSessionsByAgent,
  partitionSessionsByMode,
  requiresExplicitPromotion,
  selectArchivedSessions,
  selectExternalDiscoveredSessions,
  selectPersistentSessions,
  selectRecentSessions,
  selectResumableSessions,
  selectRunningSessions,
  selectTaskEphemeralSessions
} from './studio-session-selectors'
import { STUDIO_SESSION_RETENTION_MS, STUDIO_SESSION_RETENTION_TIERS } from './studio-session-types'
import { parseStudioSession } from './studio-session-schema'
import type { AiVaultSession } from './ai-vault-types'
import type { SleepingAgentSessionRecord } from './agent-session-resume'
import type { StudioSession } from './studio-session-types'

// ─── parseStudioSession ────────────────────────────────────────────────────────

describe('parseStudioSession', () => {
  it('parses a valid minimal session', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: '2026-07-01T10:00:00.000Z',
      recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true },
      createdAt: '2026-07-01T09:00:00.000Z',
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: 'Fix authentication bug',
      cwd: '/home/user/project',
      branch: 'feat/auth',
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    if (result.ok) {
      expect(result.value.id).toBe(raw.id)
      expect(result.value.mode).toBe('external_discovered')
    } else {
      expect.fail('expected valid session')
    }
  })

  it('rejects a session with an empty id', () => {
    const raw = {
      id: '',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toMatch('id:')
    }
  })

  it('rejects an unknown mode', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'unknown_mode',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toMatch('mode:')
    }
  })

  it('rejects unknown sourceSystem', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'unknown',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toMatch('sourceSystem:')
    }
  })

  it('rejects unknown provenance', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'unknown_prov',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toMatch('provenance:')
    }
  })

  it('rejects unknown lifecycle', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'unknown_lifecycle',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toMatch('lifecycle:')
    }
  })

  it('accepts null lastInteractionAt', () => {
    const raw = {
      id: '01912a0b-0000-0000-0000-000000000001',
      sourceSystem: 'external',
      agent: 'claude',
      lifecycle: 'active',
      mode: 'external_discovered',
      retentionTier: 'short',
      provenance: 'external_scan',
      lastInteractionAt: null,
      recoverabilitySignal: null,
      createdAt: null,
      updatedAt: '2026-07-01T10:00:00.000Z',
      isConfirmed: false,
      title: null,
      cwd: null,
      branch: null,
      executionHostId: 'local'
    }
    const result = parseStudioSession(raw)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.lastInteractionAt).toBeNull()
    }
  })
})

// ─── partitionSessionsByMode ─────────────────────────────────────────────────

describe('partitionSessionsByMode', () => {
  it('partitions sessions into the correct mode groups', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'running' }),
      makeSession({ id: '2', mode: 'persistent' }),
      makeSession({ id: '3', mode: 'external_discovered' }),
      makeSession({ id: '4', mode: 'archived' }),
      makeSession({ id: '5', mode: 'task_ephemeral' })
    ]
    const groups = partitionSessionsByMode(sessions)
    expect(groups.running.map((s) => s.id)).toEqual(['1'])
    expect(groups.persistent.map((s) => s.id)).toEqual(['2'])
    expect(groups.externalDiscovered.map((s) => s.id)).toEqual(['3'])
    expect(groups.archived.map((s) => s.id)).toEqual(['4'])
    expect(groups.taskEphemeral.map((s) => s.id)).toEqual(['5'])
  })

  it('sorts each group by lastInteractionAt DESC', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'running', lastInteractionAt: '2026-07-01T09:00:00.000Z' }),
      makeSession({ id: '2', mode: 'running', lastInteractionAt: '2026-07-01T11:00:00.000Z' }),
      makeSession({ id: '3', mode: 'running', lastInteractionAt: '2026-07-01T10:00:00.000Z' })
    ]
    const groups = partitionSessionsByMode(sessions)
    expect(groups.running.map((s) => s.id)).toEqual(['2', '3', '1'])
  })

  it('handles empty input', () => {
    const groups = partitionSessionsByMode([])
    expect(groups.running).toEqual([])
    expect(groups.persistent).toEqual([])
    expect(groups.externalDiscovered).toEqual([])
    expect(groups.archived).toEqual([])
    expect(groups.taskEphemeral).toEqual([])
  })

  it('handles sessions with null lastInteractionAt (sorted last)', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'running', lastInteractionAt: '2026-07-01T10:00:00.000Z' }),
      makeSession({ id: '2', mode: 'running', lastInteractionAt: null })
    ]
    const groups = partitionSessionsByMode(sessions)
    expect(groups.running[0].id).toBe('1')
    expect(groups.running[1].id).toBe('2')
  })
})

// ─── groupSessionsByAgent ─────────────────────────────────────────────────────

describe('groupSessionsByAgent', () => {
  it('groups sessions by agent', () => {
    const sessions = [
      makeSession({ id: '1', agent: 'claude' }),
      makeSession({ id: '2', agent: 'codex' }),
      makeSession({ id: '3', agent: 'claude' })
    ]
    const groups = groupSessionsByAgent(sessions)
    expect(groups['claude'].map((s) => s.id)).toEqual(['1', '3'])
    expect(groups['codex'].map((s) => s.id)).toEqual(['2'])
  })

  it('sorts each agent group by lastInteractionAt DESC', () => {
    const sessions = [
      makeSession({ id: '1', agent: 'claude', lastInteractionAt: '2026-07-01T09:00:00.000Z' }),
      makeSession({ id: '2', agent: 'claude', lastInteractionAt: '2026-07-01T11:00:00.000Z' })
    ]
    const groups = groupSessionsByAgent(sessions)
    expect(groups['claude'][0].id).toBe('2')
    expect(groups['claude'][1].id).toBe('1')
  })
})

// ─── Selector functions ───────────────────────────────────────────────────────

describe('selectRunningSessions', () => {
  it('includes running and active persistent sessions', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'running' }),
      makeSession({ id: '2', mode: 'persistent', lifecycle: 'active' }),
      makeSession({ id: '3', mode: 'persistent', lifecycle: 'ended' })
    ]
    const result = selectRunningSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['1', '2'])
  })
})

describe('selectPersistentSessions', () => {
  it('returns only persistent mode sessions', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'persistent' }),
      makeSession({ id: '2', mode: 'running' }),
      makeSession({ id: '3', mode: 'external_discovered' })
    ]
    const result = selectPersistentSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['1'])
  })
})

describe('selectRecentSessions', () => {
  it('returns ended sessions within the threshold', () => {
    const within = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const outside = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    const sessions = [
      makeSession({ id: '1', lifecycle: 'ended', lastInteractionAt: within }),
      makeSession({ id: '2', lifecycle: 'ended', lastInteractionAt: outside }),
      makeSession({ id: '3', lifecycle: 'active', lastInteractionAt: within })
    ]
    const result = selectRecentSessions(sessions, 7)
    expect(result.map((s) => s.id)).toEqual(['1'])
  })

  it('does not return non-ended sessions', () => {
    const within = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const sessions = [
      makeSession({ id: '1', lifecycle: 'active', lastInteractionAt: within }),
      makeSession({ id: '2', lifecycle: 'sleeping', lastInteractionAt: within })
    ]
    const result = selectRecentSessions(sessions, 7)
    expect(result).toEqual([])
  })
})

describe('selectTaskEphemeralSessions', () => {
  it('returns only task_ephemeral sessions', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'task_ephemeral' }),
      makeSession({ id: '2', mode: 'persistent' })
    ]
    const result = selectTaskEphemeralSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['1'])
  })
})

describe('selectExternalDiscoveredSessions', () => {
  it('returns only external_discovered sessions sorted by recency', () => {
    const sessions = [
      makeSession({
        id: '1',
        mode: 'external_discovered',
        lastInteractionAt: '2026-07-01T09:00:00.000Z'
      }),
      makeSession({
        id: '2',
        mode: 'external_discovered',
        lastInteractionAt: '2026-07-01T11:00:00.000Z'
      }),
      makeSession({ id: '3', mode: 'persistent' })
    ]
    const result = selectExternalDiscoveredSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['2', '1'])
  })
})

describe('selectArchivedSessions', () => {
  it('returns only archived mode sessions', () => {
    const sessions = [
      makeSession({ id: '1', mode: 'archived' }),
      makeSession({ id: '2', mode: 'persistent' })
    ]
    const result = selectArchivedSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['1'])
  })
})

describe('selectResumableSessions', () => {
  it('excludes recovery_required sessions', () => {
    const sessions = [
      makeSession({ id: '1', lifecycle: 'active', lastInteractionAt: '2026-07-19T12:00:00.000Z' }),
      makeSession({
        id: '2',
        lifecycle: 'recovery_required',
        lastInteractionAt: '2026-07-19T12:01:00.000Z'
      }),
      makeSession({
        id: '3',
        lifecycle: 'archived',
        lastInteractionAt: '2026-07-19T12:02:00.000Z'
      }),
      makeSession({
        id: '4',
        lifecycle: 'cancelled',
        lastInteractionAt: '2026-07-19T12:03:00.000Z'
      }),
      makeSession({
        id: '5',
        lifecycle: 'active',
        lastInteractionAt: '2026-07-19T12:04:00.000Z',
        recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true }
      })
    ]
    const result = selectResumableSessions(sessions)
    expect(result.map((s) => s.id)).toEqual(['5', '4', '3', '1'])
  })
})

// ─── Promotion / archive predicates ──────────────────────────────────────────

describe('requiresExplicitPromotion', () => {
  it('returns true for unconfirmed external_discovered sessions', () => {
    const s = makeSession({ mode: 'external_discovered', isConfirmed: false })
    expect(requiresExplicitPromotion(s)).toBe(true)
  })

  it('returns false for confirmed external_discovered sessions', () => {
    const s = makeSession({ mode: 'external_discovered', isConfirmed: true })
    expect(requiresExplicitPromotion(s)).toBe(false)
  })

  it('returns false for persistent sessions', () => {
    const s = makeSession({ mode: 'persistent', isConfirmed: false })
    expect(requiresExplicitPromotion(s)).toBe(false)
  })
})

describe('canPromote', () => {
  it('returns true for external source, external_discovered mode, non-terminated lifecycle', () => {
    const s = makeSession({
      sourceSystem: 'external',
      mode: 'external_discovered',
      lifecycle: 'active'
    })
    expect(canPromote(s)).toBe(true)
  })

  it('returns false for orca source', () => {
    const s = makeSession({
      sourceSystem: 'orca',
      mode: 'external_discovered',
      lifecycle: 'active'
    })
    expect(canPromote(s)).toBe(false)
  })

  it('returns false for archived lifecycle', () => {
    const s = makeSession({
      sourceSystem: 'external',
      mode: 'external_discovered',
      lifecycle: 'archived'
    })
    expect(canPromote(s)).toBe(false)
  })

  it('returns false for cancelled lifecycle', () => {
    const s = makeSession({
      sourceSystem: 'external',
      mode: 'external_discovered',
      lifecycle: 'cancelled'
    })
    expect(canPromote(s)).toBe(false)
  })

  it('returns false for persistent mode', () => {
    const s = makeSession({ sourceSystem: 'external', mode: 'persistent' })
    expect(canPromote(s)).toBe(false)
  })
})

describe('canArchive', () => {
  it('returns true for non-archived non-terminated sessions', () => {
    const s = makeSession({ mode: 'persistent', lifecycle: 'active' })
    expect(canArchive(s)).toBe(true)
  })

  it('returns false for already archived mode', () => {
    const s = makeSession({ mode: 'archived' })
    expect(canArchive(s)).toBe(false)
  })

  it('returns false for cancelled lifecycle', () => {
    const s = makeSession({ mode: 'persistent', lifecycle: 'cancelled' })
    expect(canArchive(s)).toBe(false)
  })

  it('returns false for recovery_required lifecycle', () => {
    const s = makeSession({ mode: 'persistent', lifecycle: 'recovery_required' })
    expect(canArchive(s)).toBe(false)
  })
})

// ─── computeRecencyProjection ────────────────────────────────────────────────

describe('computeRecencyProjection', () => {
  it('returns "recent" for sessions within the window', () => {
    const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const s = makeSession({ lastInteractionAt: recent })
    expect(computeRecencyProjection(s)).toBe('recent')
  })

  it('returns "stale" for sessions older than the window but within 3x', () => {
    const stale = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    const s = makeSession({ lastInteractionAt: stale, retentionTier: 'medium' })
    expect(computeRecencyProjection(s, 7 * 24 * 60 * 60 * 1000)).toBe('stale')
  })
})

// ─── fromAiVaultSession ─────────────────────────────────────────────────────

describe('fromAiVaultSession', () => {
  it('maps a vault session with conversation turns', () => {
    const vault: AiVaultSession = {
      id: 'vault_1',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'sess_abc',
      title: 'Fix bug #42',
      cwd: '/project',
      branch: 'main',
      model: 'sonnet',
      filePath: '/home/.claude/sessions/sess_abc.jsonl',
      codexHome: null,
      createdAt: '2026-07-01T09:00:00.000Z',
      updatedAt: '2026-07-01T10:00:00.000Z',
      modifiedAt: '2026-07-01T10:00:00.000Z',
      messageCount: 5,
      totalTokens: 1000,
      previewMessages: [{ role: 'user', text: 'hello', timestamp: '2026-07-01T09:01:00.000Z' }],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: 'claude --resume sess_abc',
      subagent: null
    }

    const studio = fromAiVaultSession(vault)

    expect(studio.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(studio.sourceSystem).toBe('external')
    expect(studio.agent).toBe('claude')
    expect(studio.mode).toBe('external_discovered')
    expect(studio.lifecycle).toBe('active')
    expect(studio.isConfirmed).toBe(false)
    expect(studio.title).toBe('Fix bug #42')
    expect(studio.cwd).toBe('/project')
    expect(studio.branch).toBe('main')
    // The scanned model reaches the Agent list's summary line.
    expect(studio.model).toBe('sonnet')
    expect(studio.provenance).toBe('external_scan')
    expect(studio.recoverabilitySignal).toEqual({
      kind: 'provider_session',
      hasConversationTurns: true
    })
  })

  it('derives recoverabilitySignal from subagentTranscriptCount when no turns', () => {
    const vault: AiVaultSession = {
      id: 'vault_2',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'sess_def',
      title: 'Empty session',
      cwd: null,
      branch: null,
      model: null,
      filePath: '/home/.claude/sessions/sess_def.jsonl',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-07-01T10:00:00.000Z',
      messageCount: 0,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 2,
      resumeCommand: 'claude --resume sess_def',
      subagent: null
    }

    const studio = fromAiVaultSession(vault)

    expect(studio.recoverabilitySignal).toEqual({ kind: 'subagent_transcript', count: 2 })
  })

  it('uses queuedMessageCount when no turns and no subagents', () => {
    const vault: AiVaultSession = {
      id: 'vault_3',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'sess_ghi',
      title: 'Queued only',
      cwd: null,
      branch: null,
      model: null,
      filePath: '/home/.claude/sessions/sess_ghi.jsonl',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-07-01T10:00:00.000Z',
      messageCount: 0,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 1,
      subagentTranscriptCount: 0,
      resumeCommand: 'claude --resume sess_ghi',
      subagent: null
    }

    const studio = fromAiVaultSession(vault)

    expect(studio.recoverabilitySignal).toEqual({ kind: 'queued_message', count: 1 })
  })

  it('uses "none" when session is completely empty', () => {
    const vault: AiVaultSession = {
      id: 'vault_4',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'sess_empty',
      title: 'Empty',
      cwd: null,
      branch: null,
      model: null,
      filePath: '/home/.claude/sessions/sess_empty.jsonl',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-07-01T10:00:00.000Z',
      messageCount: 0,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: 'claude --resume sess_empty',
      subagent: null
    }

    const studio = fromAiVaultSession(vault)

    expect(studio.recoverabilitySignal).toEqual({ kind: 'none' })
  })
})

// ─── fromOrcaSleepingSession ────────────────────────────────────────────────

describe('fromOrcaSleepingSession', () => {
  it('maps worktree-sleep origin to sleeping lifecycle', () => {
    const record = makeSleepingRecord({
      origin: 'worktree-sleep',
      paneKey: 'pane_1',
      tabId: 'tab_1',
      worktreeId: 'wt_001',
      agent: 'claude'
    })

    const studio = fromOrcaSleepingSession(record)

    expect(studio.sourceSystem).toBe('orca')
    expect(studio.mode).toBe('running')
    expect(studio.lifecycle).toBe('sleeping')
    expect(studio.isConfirmed).toBe(true)

    const binding = buildBindingFromOrcaSession(record)
    expect(binding.runtimeRef?.worktreeId).toBe('wt_001')
    expect(binding.runtimeRef?.paneKey).toBe('pane_1')
    expect(binding.runtimeRef?.tabId).toBe('tab_1')
  })

  it('maps working state to active lifecycle with conversation turns signal', () => {
    const record = makeSleepingRecord({
      origin: 'quit',
      paneKey: 'pane_2',
      worktreeId: 'wt_002',
      agent: 'gemini',
      state: 'working'
    })

    const studio = fromOrcaSleepingSession(record)

    expect(studio.lifecycle).toBe('active')
    expect(studio.recoverabilitySignal).toEqual({
      kind: 'provider_session',
      hasConversationTurns: true
    })
  })

  it('uses lastAssistantMessage presence as lastInteractionAt signal', () => {
    const record = makeSleepingRecord({
      origin: 'live',
      paneKey: 'pane_3',
      tabId: 'tab_3',
      worktreeId: 'wt_003',
      agent: 'codex',
      lastAssistantMessage: 'I found the issue'
    })

    const studio = fromOrcaSleepingSession(record)

    expect(studio.lastInteractionAt).not.toBeNull()
  })
})

// ─── Binding builders ─────────────────────────────────────────────────────────

describe('buildBindingFromAiVaultSession', () => {
  it('creates a binding with null runtimeRef and isStudioOwned=false', () => {
    const vault: AiVaultSession = {
      id: 'vault_1',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'sess_abc',
      title: 'Test',
      cwd: null,
      branch: null,
      model: null,
      filePath: '/path/sess.jsonl',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-07-01T00:00:00.000Z',
      messageCount: 0,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: '',
      subagent: null
    }
    const binding = buildBindingFromAiVaultSession(vault, { managedAgentId: 'managed-agent-1' })
    expect(binding.nativeSessionRef).toEqual({ key: 'session_id', value: 'sess_abc' })
    expect(binding.runtimeRef).toBeNull()
    expect(binding.isStudioOwned).toBe(false)
    expect(binding.managedAgentId).toBe('managed-agent-1')
    expect(binding.bindingId).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('buildBindingFromOrcaSession', () => {
  it('creates a binding with runtimeRef and isStudioOwned=false', () => {
    const record = makeSleepingRecord({
      paneKey: 'pane_x',
      tabId: 'tab_y',
      worktreeId: 'wt_xyz'
    })
    const binding = buildBindingFromOrcaSession(record)
    expect(binding.nativeSessionRef).toEqual({ key: 'session_id', value: 'sess_orca_001' })
    expect(binding.runtimeRef?.worktreeId).toBe('wt_xyz')
    expect(binding.runtimeRef?.paneKey).toBe('pane_x')
    expect(binding.isStudioOwned).toBe(false)
  })
})

describe('buildBindingFromLiveAgentStatus', () => {
  it('joins a provider session to the live pane runtime coordinates', () => {
    const binding = buildBindingFromLiveAgentStatus(
      {
        paneKey: 'tab-1:leaf-1',
        tabId: 'tab-1',
        worktreeId: 'repo::/tmp/worktree',
        providerSession: { key: 'session_id', id: 'provider-session-1' }
      },
      { managedAgentId: 'managed-agent-1' }
    )

    expect(binding).toEqual({
      bindingId: 'live:tab-1:leaf-1:session_id:provider-session-1',
      managedAgentId: 'managed-agent-1',
      nativeSessionRef: { key: 'session_id', value: 'provider-session-1' },
      runtimeRef: {
        worktreeId: 'repo::/tmp/worktree',
        paneKey: 'tab-1:leaf-1',
        tabId: 'tab-1'
      },
      isStudioOwned: false
    })
  })

  it('does not create a binding without authoritative pane coordinates', () => {
    expect(
      buildBindingFromLiveAgentStatus({
        paneKey: '',
        worktreeId: 'repo::/tmp/worktree',
        providerSession: { key: 'session_id', id: 'provider-session-1' }
      })
    ).toBeNull()
  })
})

// ─── Retention constants ─────────────────────────────────────────────────────

describe('STUDIO_SESSION_RETENTION_MS', () => {
  it('has null for session tier', () => {
    expect(STUDIO_SESSION_RETENTION_MS['session']).toBeNull()
  })

  it('has null for forever tier', () => {
    expect(STUDIO_SESSION_RETENTION_MS['forever']).toBeNull()
  })

  it('has positive values for short, medium, long', () => {
    expect(STUDIO_SESSION_RETENTION_MS['short']).toBe(7 * 24 * 60 * 60 * 1000)
    expect(STUDIO_SESSION_RETENTION_MS['medium']).toBe(30 * 24 * 60 * 60 * 1000)
    expect(STUDIO_SESSION_RETENTION_MS['long']).toBe(90 * 24 * 60 * 60 * 1000)
  })

  it('covers all retention tiers', () => {
    for (const tier of STUDIO_SESSION_RETENTION_TIERS) {
      expect(STUDIO_SESSION_RETENTION_MS[tier]).toBeDefined()
    }
  })
})

// ─── Test helpers ─────────────────────────────────────────────────────────────

function makeSession(
  overrides: Partial<{
    id: string
    sourceSystem: 'studio' | 'orca' | 'external'
    agent: string
    mode: 'persistent' | 'running' | 'task_ephemeral' | 'external_discovered' | 'archived'
    lifecycle:
      | 'active'
      | 'sleeping'
      | 'ended'
      | 'promoted'
      | 'demoted'
      | 'archived'
      | 'cancelled'
      | 'recovery_required'
    retentionTier: 'session' | 'short' | 'medium' | 'long' | 'forever'
    provenance:
      | 'studio_launch'
      | 'studio_resume'
      | 'external_scan'
      | 'promoted'
      | 'forked'
      | 'ingested'
    lastInteractionAt: string | null
    recoverabilitySignal: { kind: string; [key: string]: unknown } | null
    isConfirmed: boolean
  }>
): StudioSession {
  return {
    id: '01912a0b-0000-0000-0000-000000000001',
    sourceSystem: 'external',
    agent: 'claude',
    lifecycle: 'active',
    mode: 'external_discovered',
    retentionTier: 'short',
    provenance: 'external_scan',
    lastInteractionAt: '2026-07-01T10:00:00.000Z',
    recoverabilitySignal: { kind: 'provider_session', hasConversationTurns: true },
    createdAt: '2026-07-01T09:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
    isConfirmed: false,
    title: 'Test session',
    cwd: '/test/project',
    branch: null,
    executionHostId: 'local',
    ...overrides
  } as StudioSession
}

function makeSleepingRecord(
  overrides: Partial<{
    origin: 'worktree-sleep' | 'quit' | 'live'
    paneKey: string | null
    tabId: string | null
    worktreeId: string
    agent: string
    state: string
    lastAssistantMessage: string | null
  }>
): SleepingAgentSessionRecord {
  return {
    paneKey: 'pane_default',
    worktreeId: 'wt_default',
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'sess_orca_001' },
    prompt: '',
    state: 'idle',
    capturedAt: Date.now(),
    updatedAt: Date.now(),
    origin: 'worktree-sleep',
    ...overrides
  } as SleepingAgentSessionRecord
}
