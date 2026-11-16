import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import {
  aiVaultReadTimeoutMs,
  readAiVaultSessions,
  selectEntriesAfterAiVaultRefresh,
  shouldUseAiVaultDelta
} from './read-ai-vault-sessions'
import {
  sharedAiVaultCache,
  sharedAiVaultLastFetchBySystem,
  sharedAiVaultRefreshByScope
} from './unified-session-cache'

afterEach(() => {
  vi.unstubAllGlobals()
  sharedAiVaultCache.clear()
  sharedAiVaultLastFetchBySystem.clear()
  sharedAiVaultRefreshByScope.clear()
})

describe('shouldUseAiVaultDelta', () => {
  const snapshot = {
    hasSnapshot: true,
    watermark: '2026-08-22T12:00:00.000Z',
    lastFullReconcile: 1_000,
    now: 2_000,
    fullReconcileIntervalMs: 60_000
  }

  it('uses an incremental scan for a warm non-forced refresh', () => {
    expect(shouldUseAiVaultDelta({ ...snapshot, force: false })).toBe(true)
  })

  it('forces a full reconcile when the user explicitly refreshes', () => {
    expect(shouldUseAiVaultDelta({ ...snapshot, force: true })).toBe(false)
  })
})

describe('AI Vault refresh fallback', () => {
  it('keeps each owner resume address when native IDs are identical across hosts', async () => {
    const local: AiVaultSession = {
      id: 'source-local',
      executionHostId: 'local',
      agent: 'openclaw',
      sessionId: 'agent:main:shared',
      title: 'Local',
      cwd: '/work',
      branch: null,
      model: null,
      filePath: '/provider/state.db',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-10-11T00:00:00Z',
      messageCount: 1,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: '',
      subagent: null
    }
    vi.stubGlobal('window', {
      api: {
        aiVault: {
          listSessions: vi.fn().mockResolvedValue({
            sessions: [
              local,
              { ...local, id: 'source-remote', executionHostId: 'ssh:peer', title: 'Remote' }
            ],
            issues: [],
            scannedAt: 'first'
          })
        }
      }
    })
    const result = await readAiVaultSessions({
      selectedSystem: 'openclaw',
      force: true,
      managedInstances: [],
      liveRuntimeBindings: new Map([
        [
          `local:openclaw:${local.sessionId}`,
          {
            bindingId: 'local-live',
            nativeSessionRef: { key: 'session_id', value: local.sessionId },
            runtimeRef: { paneKey: 'local-pane', worktreeId: 'local-worktree' },
            isStudioOwned: false
          }
        ]
      ])
    })
    expect(result.sessions).toHaveLength(2)
    expect(result.resumeMetadata.size).toBe(2)
    expect(
      result.sessions.map((row) => result.resumeMetadata.get(row.id)?.executionHostId)
    ).toEqual(['local', 'ssh:peer'])
    expect(result.sessions.map((row) => row.mode)).toEqual(['running', 'external_discovered'])
    expect(result.bindings.get(result.sessions[1].id)?.runtimeRef).toBeNull()
  })
  it('keeps native sessions sharing one SQLite database as independent directory entries', async () => {
    const first: AiVaultSession = {
      id: 'first',
      executionHostId: 'local',
      agent: 'openclaw',
      sessionId: 'agent:main:first',
      title: 'First',
      cwd: '/workspace',
      branch: null,
      model: null,
      filePath: '/native/state/openclaw.sqlite',
      codexHome: null,
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-10-11T00:00:00Z',
      messageCount: 1,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: '',
      subagent: null,
      providerArchived: false,
      providerArchiveAvailable: true
    }
    vi.stubGlobal('window', {
      api: {
        aiVault: {
          listSessions: vi.fn().mockResolvedValue({
            sessions: [
              first,
              {
                ...first,
                id: 'second',
                sessionId: 'agent:main:second',
                title: 'Second',
                providerArchived: true
              }
            ],
            issues: [],
            scannedAt: 'now'
          })
        }
      }
    })
    const result = await readAiVaultSessions({
      selectedSystem: 'openclaw',
      force: true,
      managedInstances: [],
      liveRuntimeBindings: new Map()
    })
    expect(result.sessions.map((row) => row.title)).toEqual(['First', 'Second'])
    expect(
      [...result.resumeMetadata.values()].map((row) => [row?.sessionId, row?.providerArchived])
    ).toEqual([
      ['agent:main:first', false],
      ['agent:main:second', true]
    ])
  })

  it('refreshes native owner capabilities and archive state without transcript changes', async () => {
    const row: AiVaultSession = {
      id: 'remote-codex',
      executionHostId: 'runtime:remote',
      agent: 'codex',
      sessionId: 'native-thread',
      title: 'Thread',
      cwd: '/workspace',
      branch: null,
      model: null,
      filePath: '/codex/sessions/thread.jsonl',
      codexHome: '/codex',
      createdAt: null,
      updatedAt: null,
      modifiedAt: '2026-10-11T00:00:00Z',
      messageCount: 1,
      totalTokens: 0,
      previewMessages: [],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: '',
      subagent: null
    }
    const listSessions = vi.fn().mockResolvedValue({
      sessions: [row],
      issues: [],
      scannedAt: 'first'
    })
    vi.stubGlobal('window', { api: { aiVault: { listSessions } } })
    const options = {
      selectedSystem: 'codex' as const,
      force: false,
      managedInstances: [],
      liveRuntimeBindings: new Map()
    }
    const first = await readAiVaultSessions(options)
    expect([...first.resumeMetadata.values()][0]?.providerArchiveAvailable).toBeUndefined()
    listSessions.mockResolvedValue({
      sessions: [{ ...row, providerArchiveAvailable: true, providerArchived: true }],
      issues: [],
      scannedAt: 'second'
    })
    sharedAiVaultLastFetchBySystem.set('codex', 0)
    const second = await readAiVaultSessions(options)
    expect(second.sessions[0]?.id).toBe(first.sessions[0]?.id)
    expect([...second.resumeMetadata.values()][0]).toMatchObject({
      providerArchiveAvailable: true,
      providerArchived: true
    })
  })

  it('does not send the desktop-only WorkBuddy system to the TUI transcript scanner', async () => {
    const listSessions = vi.fn()
    vi.stubGlobal('window', { api: { aiVault: { listSessions } } })
    expect(
      await readAiVaultSessions({
        selectedSystem: 'workbuddy',
        force: true,
        managedInstances: [],
        liveRuntimeBindings: new Map()
      })
    ).toEqual({ sessions: [], bindings: new Map(), resumeMetadata: new Map(), settled: true })
    expect(listSessions).not.toHaveBeenCalled()
  })

  it('uses a provider-scoped watermark and discovery filter', async () => {
    const listSessions = vi.fn().mockResolvedValue({ sessions: [], issues: [], scannedAt: 'new' })
    vi.stubGlobal('window', { api: { aiVault: { listSessions } } })
    const now = Date.now()
    sharedAiVaultCache.set('claude', new Map())
    sharedAiVaultCache.set('openclaw', new Map())
    sharedAiVaultRefreshByScope.set('claude', {
      watermark: 'claude-watermark',
      lastFullReconcile: now
    })
    sharedAiVaultRefreshByScope.set('openclaw', {
      watermark: 'openclaw-watermark',
      lastFullReconcile: now
    })
    const options = { force: false, managedInstances: [], liveRuntimeBindings: new Map() }
    await readAiVaultSessions({ ...options, selectedSystem: 'claude' })
    await readAiVaultSessions({ ...options, selectedSystem: 'openclaw' })
    expect(listSessions).toHaveBeenNthCalledWith(1, {
      limit: 1000,
      agents: ['claude'],
      since: 'claude-watermark'
    })
    expect(listSessions).toHaveBeenNthCalledWith(2, {
      limit: 1000,
      agents: ['openclaw'],
      since: 'openclaw-watermark'
    })
  })

  it('gives an explicit full refresh a longer but bounded read window', () => {
    expect(aiVaultReadTimeoutMs(false)).toBe(5_000)
    expect(aiVaultReadTimeoutMs(true)).toBe(10_000)
  })

  it('does not discard the cached directory or advance its watermark after a partial scan', async () => {
    const listSessions = vi.fn().mockResolvedValue({
      sessions: [],
      issues: [{ agent: 'claude', kind: 'scope', path: '/unavailable', message: 'unavailable' }],
      scannedAt: 'new-watermark'
    })
    vi.stubGlobal('window', { api: { aiVault: { listSessions } } })
    sharedAiVaultCache.set('claude', new Map())
    sharedAiVaultRefreshByScope.set('claude', {
      watermark: 'old-watermark',
      lastFullReconcile: 1
    })
    const result = await readAiVaultSessions({
      selectedSystem: 'claude',
      force: true,
      managedInstances: [],
      liveRuntimeBindings: new Map()
    })
    expect(result.settled).toBe(false)
    expect(sharedAiVaultCache.has('claude')).toBe(true)
    expect(sharedAiVaultRefreshByScope.get('claude')?.watermark).toBe('old-watermark')
  })

  it('invalidates narrower delta watermarks after a complete all-provider reconcile', async () => {
    vi.stubGlobal('window', {
      api: {
        aiVault: {
          listSessions: vi.fn().mockResolvedValue({ sessions: [], issues: [], scannedAt: 'new' })
        }
      }
    })
    sharedAiVaultRefreshByScope.set('claude', {
      watermark: 'old-claude',
      lastFullReconcile: 1
    })
    sharedAiVaultLastFetchBySystem.set('claude', Date.now())
    await readAiVaultSessions({
      selectedSystem: 'all',
      force: true,
      managedInstances: [],
      liveRuntimeBindings: new Map()
    })
    expect(sharedAiVaultRefreshByScope.has('claude')).toBe(false)
    expect(sharedAiVaultLastFetchBySystem.has('claude')).toBe(false)
    expect(sharedAiVaultRefreshByScope.get('all')?.watermark).toBe('new')
  })

  it('treats a superseded scan as unfinished instead of an empty authoritative result', async () => {
    vi.stubGlobal('window', {
      api: {
        aiVault: {
          listSessions: vi.fn().mockResolvedValue({
            sessions: [],
            issues: [],
            scannedAt: 'new-watermark',
            cancelled: true
          })
        }
      }
    })
    sharedAiVaultCache.set('claude', new Map())
    const result = await readAiVaultSessions({
      selectedSystem: 'claude',
      force: true,
      managedInstances: [],
      liveRuntimeBindings: new Map()
    })
    expect(result.settled).toBe(false)
    expect(sharedAiVaultCache.has('claude')).toBe(true)
  })

  it('retains the durable directory snapshot while a slow scan is still running', () => {
    const cached = [{ id: 'hermes:trader' }]
    expect(
      selectEntriesAfterAiVaultRefresh({
        freshEntries: [],
        cachedEntries: cached,
        sourceSettled: false
      })
    ).toEqual(cached)
  })

  it('atomically replaces the snapshot after a scan settles', () => {
    const fresh = [{ id: 'hermes:muse' }, { id: 'hermes:seer' }]
    expect(
      selectEntriesAfterAiVaultRefresh({
        freshEntries: fresh,
        cachedEntries: [{ id: 'hermes:trader' }],
        sourceSettled: true
      })
    ).toEqual(fresh)
  })
})
