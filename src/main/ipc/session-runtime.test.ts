/**
 * Contract tests for the session-runtime IPC bridge.
 *
 * Verifies that:
 * - All four IPC channels are registered (discover, list, capabilities, systems)
 * - Channels return the expected envelope shape (ok, correlation_id)
 * - Capabilities returns a Record keyed by RuntimeSystem
 * - Systems returns the canonical native-system list
 * - No mutating operations are wired (new, load, resume, prompt, cancel)
 * - The aiVault scanner is the data source (no external package imports)
 *
 * Does NOT start a full Electron app — mocks ipcMain so the handler can be
 * tested in isolation from the rest of the main process.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

// Mock electron before importing the handler
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn()
  }
}))

// Mock the ai-vault scanner used by the handler
const mocks = vi.hoisted(() => ({
  scanLocalAiVaultSessions: vi.fn(),
  listWorkBuddyRuntimeSessions: vi.fn()
}))

vi.mock('./ai-vault', () => ({
  scanLocalAiVaultSessions: mocks.scanLocalAiVaultSessions
}))

vi.mock('./session-runtime-workbuddy', () => ({
  listWorkBuddyRuntimeSessions: mocks.listWorkBuddyRuntimeSessions
}))

vi.mock('console', () => ({
  ...console,
  error: vi.fn(),
  warn: vi.fn()
}))

type ChannelHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>

describe('session-runtime IPC contract', () => {
  let ipcMainHandle: ReturnType<typeof vi.fn>
  let registerSessionRuntimeHandlers: () => void

  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.listWorkBuddyRuntimeSessions.mockResolvedValue([])

    // Default mock: empty scan result, no issues
    mocks.scanLocalAiVaultSessions.mockResolvedValue({
      sessions: [],
      issues: [],
      scannedAt: new Date().toISOString()
    })

    // Re-import to reset module state
    vi.resetModules()

    const electronMod = await import('electron')
    ipcMainHandle = vi.mocked(electronMod.ipcMain.handle) as unknown as ReturnType<typeof vi.fn>

    const mod = await import('./session-runtime')
    registerSessionRuntimeHandlers = mod.registerSessionRuntimeHandlers as unknown as (
      runtime?: unknown
    ) => void
  })

  it('registers the read-only channels plus focus', () => {
    registerSessionRuntimeHandlers()
    expect(ipcMainHandle).toHaveBeenCalledTimes(5)
    const channelNames: string[] = ipcMainHandle.mock.calls.map(
      (call) => (call as unknown as [string, ...unknown[]])[0]
    )
    expect(channelNames).toContain('sessionRuntime:discover')
    expect(channelNames).toContain('sessionRuntime:list')
    expect(channelNames).toContain('sessionRuntime:capabilities')
    expect(channelNames).toContain('sessionRuntime:systems')
  })

  it('discover channel returns an ok envelope with identities', async () => {
    registerSessionRuntimeHandlers()
    const discoverCall = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:discover'
    ) as unknown as [string, ChannelHandler]
    expect(typeof discoverCall[1]).toBe('function')

    const result = (await discoverCall[1]({})) as Record<string, unknown>
    expect(result.ok).toBe(true)
    expect(typeof result.correlation_id).toBe('string')
    expect((result.correlation_id as string).startsWith('runtime-discover')).toBe(true)
    const identities = result.identities as { system: string }[]
    expect(identities.length).toBe(8)
    expect(identities.map((i) => i.system).sort()).toEqual([
      'antigravity',
      'claude',
      'codex',
      'grok',
      'hermes',
      'openclaw',
      'opencode',
      'workbuddy'
    ])
  })

  it('routes WorkBuddy snapshots through original metadata without scanning or executing a TUI', async () => {
    registerSessionRuntimeHandlers()
    const call = ipcMainHandle.mock.calls.find((entry) => entry[0] === 'sessionRuntime:list')
    if (!call) {
      throw new Error('Missing list handler')
    }
    const rows = [{ session_id: 'original-sid', cwd: '/original/project', title: 'Original' }]
    mocks.listWorkBuddyRuntimeSessions.mockResolvedValueOnce(rows)
    expect(await call[1]({}, 'workbuddy', { limit: 5 })).toMatchObject({
      ok: true,
      system: 'workbuddy',
      sessions: rows,
      list_mode: 'snapshot'
    })
    expect(mocks.listWorkBuddyRuntimeSessions).toHaveBeenCalledWith({ limit: 5 })
    expect(mocks.scanLocalAiVaultSessions).not.toHaveBeenCalled()
    mocks.listWorkBuddyRuntimeSessions.mockRejectedValueOnce(
      new Error('original installation missing')
    )
    expect(await call[1]({}, 'workbuddy')).toMatchObject({
      ok: false,
      sessions: [],
      error: 'original installation missing'
    })
  })

  it('list channel returns an ok envelope with sessions', async () => {
    mocks.scanLocalAiVaultSessions.mockResolvedValueOnce({
      sessions: [
        {
          sessionId: 'sess-1',
          title: 'Test',
          cwd: '/tmp',
          branch: 'main',
          model: 'claude-sonnet',
          modifiedAt: '2026-01-01T00:00:00Z',
          createdAt: '2025-12-01T00:00:00Z',
          messageCount: 10,
          totalTokens: 5000,
          agent: 'claude'
        }
      ],
      issues: [],
      scannedAt: new Date().toISOString()
    })

    registerSessionRuntimeHandlers()
    const listCall = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:list'
    ) as unknown as [string, ChannelHandler]
    expect(typeof listCall[1]).toBe('function')

    const result = (await listCall[1]({}, 'claude', { limit: 50 })) as Record<string, unknown>
    expect(mocks.scanLocalAiVaultSessions).toHaveBeenCalledWith({
      limit: 50,
      agents: ['claude'],
      force: false
    })
    expect(result.ok).toBe(true)
    expect(typeof result.correlation_id).toBe('string')
    expect((result.correlation_id as string).startsWith('runtime-list')).toBe(true)
    expect(result.system).toBe('claude')
    const sessions = result.sessions as Record<string, unknown>[]
    expect(sessions.length).toBe(1)
    expect(sessions[0].session_id).toBe('sess-1')
  })

  it('list channel returns errorSummary for unknown system', async () => {
    registerSessionRuntimeHandlers()
    const listCall = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:list'
    ) as unknown as [string, ChannelHandler]

    const result = (await listCall[1]({}, 'unknown-system', {})) as Record<string, unknown>
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Unknown system')
  })

  it('capabilities channel returns a Record of RuntimeSystem', async () => {
    registerSessionRuntimeHandlers()
    const capsCall = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:capabilities'
    ) as unknown as [string, ChannelHandler]

    const result = (await capsCall[1]({})) as Record<string, unknown>
    const systems = [
      'claude',
      'hermes',
      'openclaw',
      'codex',
      'grok',
      'workbuddy',
      'antigravity',
      'opencode'
    ] as const
    for (const sys of systems) {
      expect(result).toHaveProperty(sys)
      const cap = result[sys] as Record<string, unknown>
      expect(cap).toHaveProperty('status')
      expect(cap).toHaveProperty('capabilities')
      expect(Array.isArray(cap.capabilities)).toBe(true)
      expect(cap).toHaveProperty('transport')
      expect(Array.isArray(cap.transport)).toBe(true)
      expect(cap).toHaveProperty('acp')
      expect(cap).toHaveProperty('native')
    }
  })

  it('systems channel returns the canonical native-system list', async () => {
    registerSessionRuntimeHandlers()
    const systemsCall = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:systems'
    ) as unknown as [string, ChannelHandler]

    const result = (await systemsCall[1]({})) as unknown as string[]
    expect(Array.isArray(result)).toBe(true)
    expect(result).toEqual([
      'claude',
      'hermes',
      'openclaw',
      'codex',
      'grok',
      'workbuddy',
      'antigravity',
      'opencode'
    ])
  })

  it('no mutating operations are wired (new, load, resume, prompt, stream, cancel)', () => {
    registerSessionRuntimeHandlers()
    const channelNames: string[] = ipcMainHandle.mock.calls.map(
      (call) => (call as unknown as [string, ...unknown[]])[0]
    )
    const mutating = ['new', 'load', 'resume', 'prompt', 'stream', 'cancel']
    for (const op of mutating) {
      expect(channelNames.some((ch) => ch.includes(op))).toBe(false)
    }
  })
})

describe('shared/session-runtime-types', () => {
  it('RuntimeSessionSummary has required wire fields', async () => {
    const { RUNTIME_SYSTEMS } = await import('../../shared/session-runtime-types')
    expect(RUNTIME_SYSTEMS).toEqual([
      'claude',
      'hermes',
      'openclaw',
      'codex',
      'grok',
      'workbuddy',
      'antigravity',
      'opencode'
    ])
  })
})

// ── Focus handler tests (Phase 2A) ────────────────────────────────────────────

describe('sessionRuntime:focus', () => {
  let ipcMainHandle: ReturnType<typeof vi.fn>
  let registerSessionRuntimeHandlers: (runtime?: unknown) => void

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    const electronMod = await import('electron')
    ipcMainHandle = vi.mocked(electronMod.ipcMain.handle) as unknown as ReturnType<typeof vi.fn>
    const mod = await import('./session-runtime')
    registerSessionRuntimeHandlers = mod.registerSessionRuntimeHandlers as unknown as (
      runtime?: unknown
    ) => void
  })

  function getHandler(): ChannelHandler | null {
    const call = ipcMainHandle.mock.calls.find(
      (c) => (c as unknown as [string, ...unknown[]])[0] === 'sessionRuntime:focus'
    ) as unknown as [string, ChannelHandler] | undefined
    return call ? call[1] : null
  }

  // ── Runtime unavailable ─────────────────────────────────────────────────────

  it('returns blocked when runtime is not supplied', async () => {
    registerSessionRuntimeHandlers(undefined)
    const handler = getHandler()
    expect(handler).not.toBeNull()
    const result = (await handler!(null, { source: 'running', paneKey: 'pane-1' })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('orca_runtime_unavailable')
  })

  // ── Running session: success ─────────────────────────────────────────────────

  it('returns ok + handle/tabId/worktreeId when runtime.focusTerminal succeeds', async () => {
    const focusMock = vi
      .fn()
      .mockResolvedValue({ handle: 'hnd_abc', tabId: 'tab_xyz', worktreeId: 'wt_001' })
    const resolveMock = vi.fn().mockReturnValue({ handle: 'hnd_pane' })
    const identityMock = vi
      .fn()
      .mockReturnValue({ agentType: 'codex', providerSessionId: 'session-1' })
    registerSessionRuntimeHandlers({
      resolveTerminalPane: resolveMock,
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: identityMock
    })
    const handler = getHandler()
    const result = (await handler!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-1',
      tabId: 'tab_xyz',
      sessionId: 'session-1'
    })) as {
      ok: boolean
      handle: string
      tabId: string
      worktreeId: string
    }
    expect(result.ok).toBe(true)
    expect(result.handle).toBe('hnd_abc')
    expect(result.tabId).toBe('tab_xyz')
    expect(result.worktreeId).toBe('wt_001')
    expect(resolveMock).toHaveBeenCalledWith('pane-1')
    expect(focusMock).toHaveBeenCalledWith('hnd_pane')
    expect(identityMock).toHaveBeenCalledTimes(2)
  })

  it('rejects a stale cached row when the pane has a different provider identity', async () => {
    const focusMock = vi.fn()
    const resolveMock = vi.fn()
    registerSessionRuntimeHandlers({
      resolveTerminalPane: resolveMock,
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: vi
        .fn()
        .mockReturnValue({ agentType: 'codex', providerSessionId: 'current-session' })
    })
    const result = (await getHandler()!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-1',
      sessionId: 'cached-session'
    })) as { ok: boolean; error: string }
    expect(result).toMatchObject({ ok: false, error: 'session_identity_changed' })
    expect(resolveMock).not.toHaveBeenCalled()
    expect(focusMock).not.toHaveBeenCalled()
  })

  it('fails closed when the exact pane has no fresh provider identity', async () => {
    const focusMock = vi.fn()
    registerSessionRuntimeHandlers({
      resolveTerminalPane: vi.fn(),
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: vi.fn().mockReturnValue(null)
    })
    const result = (await getHandler()!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-1',
      sessionId: 'session-1'
    })) as { ok: boolean; error: string }
    expect(result).toMatchObject({ ok: false, error: 'session_identity_changed' })
    expect(focusMock).not.toHaveBeenCalled()
  })

  it('rejects a pane that rebinds while focus is in progress', async () => {
    const focusMock = vi
      .fn()
      .mockResolvedValue({ handle: 'hnd_abc', tabId: 'tab_xyz', worktreeId: 'wt_001' })
    const identityMock = vi
      .fn()
      .mockReturnValueOnce({ agentType: 'codex', providerSessionId: 'session-1' })
      .mockReturnValueOnce({ agentType: 'codex', providerSessionId: 'session-2' })
    registerSessionRuntimeHandlers({
      resolveTerminalPane: vi.fn().mockReturnValue({ handle: 'hnd_pane' }),
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: identityMock
    })
    const result = (await getHandler()!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-1',
      sessionId: 'session-1'
    })) as { ok: boolean; error: string }
    expect(result).toMatchObject({ ok: false, error: 'session_identity_changed' })
    expect(focusMock).toHaveBeenCalledTimes(1)
  })

  // ── Running session: missing paneKey ─────────────────────────────────────────

  it('returns blocked + missing_pane_key when running session has no paneKey', async () => {
    registerSessionRuntimeHandlers({ focusTerminal: vi.fn() })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'running' })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('missing_pane_key')
    expect(result.unblockTrigger).toBe('The session must be open in a terminal pane.')
  })

  // ── Running session: terminal exited ─────────────────────────────────────────

  it('returns session_exited when focusTerminal throws terminal_exited', async () => {
    const focusMock = vi.fn().mockRejectedValue(new Error('terminal_exited'))
    registerSessionRuntimeHandlers({
      resolveTerminalPane: vi.fn().mockReturnValue({ handle: 'hnd_dead' }),
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: vi
        .fn()
        .mockReturnValue({ agentType: 'codex', providerSessionId: 'session-dead' })
    })
    const handler = getHandler()
    const result = (await handler!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-dead',
      sessionId: 'session-dead'
    })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('session_exited')
    expect(result.unblockTrigger).toBe(
      'This session can no longer be focused. Restart from the Tasks view.'
    )
  })

  // ── Running session: generic focus failure ───────────────────────────────────

  it('returns focus_failed with unblockTrigger for non-exited errors', async () => {
    const focusMock = vi.fn().mockRejectedValue(new Error('pane not found'))
    registerSessionRuntimeHandlers({
      resolveTerminalPane: vi.fn().mockReturnValue({ handle: 'hnd_missing' }),
      focusTerminal: focusMock,
      getFreshAgentSessionIdentityForPane: vi
        .fn()
        .mockReturnValue({ agentType: 'codex', providerSessionId: 'session-missing' })
    })
    const handler = getHandler()
    const result = (await handler!(null, {
      source: 'running',
      system: 'codex',
      paneKey: 'pane-missing',
      sessionId: 'session-missing'
    })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('focus_failed')
    expect(result.unblockTrigger).toBe('pane not found')
  })

  // ── Non-running session: tabId alone is not an authoritative handle ──────────

  it('returns blocked when a non-running session has only a tabId', async () => {
    registerSessionRuntimeHandlers({ focusTerminal: vi.fn() })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'persistent', tabId: 'tab_old' })) as {
      ok: boolean
      error: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('session_not_in_live_pane')
  })

  // ── Non-running session: tabId fallback fails → blocked ─────────────────────

  it('returns blocked when tabId fallback also fails for non-running session', async () => {
    const focusMock = vi.fn().mockRejectedValue(new Error('tab gone'))
    registerSessionRuntimeHandlers({ focusTerminal: focusMock })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'persistent', tabId: 'tab-dead' })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('session_not_in_live_pane')
    expect(result.unblockTrigger).toBe('Start a new session from the Tasks view.')
  })

  // ── Non-running session: no tabId → blocked per source ──────────────────────

  it('returns blocked for archived session without tabId', async () => {
    registerSessionRuntimeHandlers({ focusTerminal: vi.fn() })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'archived' })) as { ok: boolean; error: string }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('archived_session_not_resumable')
  })

  it('returns blocked + external_session_requires_prompt for external_discovered without tabId', async () => {
    registerSessionRuntimeHandlers({ focusTerminal: vi.fn() })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'external_discovered' })) as {
      ok: boolean
      error: string
      unblockTrigger: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('external_session_requires_prompt')
    expect(result.unblockTrigger).toBe(
      'Open this session manually first, then use Focus from the session list.'
    )
  })

  it('returns blocked for task_ephemeral session', async () => {
    registerSessionRuntimeHandlers({ focusTerminal: vi.fn() })
    const handler = getHandler()
    const result = (await handler!(null, { source: 'task_ephemeral' })) as {
      ok: boolean
      error: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ephemeral_session_not_resumable')
  })
})
