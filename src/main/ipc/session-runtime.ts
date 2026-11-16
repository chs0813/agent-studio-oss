import type { RuntimeSessionEntry } from './session-runtime-summaries'
import { errorSummary, okListSummary } from './session-runtime-summaries'
/**
 * Session Runtime IPC bridge — read-only surface for the Sessions UI pane.
 *
 * Provides discover/list/capabilities/systems from Orca's own session scanners.
 * No new/load/resume/prompt are wired — those belong to the Studio domain and
 * must not be reachable from the Orca UI pane.
 *
 * Uses Orca's own aiVault scanning primitives; requires no external packages.
 */
import type { IpcMainInvokeEvent } from 'electron'
import * as electron from 'electron'
import { recognizeAgentProcessFromCommandLine } from '../../shared/agent-process-recognition'
import { getFreshProcessTableSnapshot } from '../../shared/process-table-snapshot-reader'
import type {
  RuntimeCapabilities,
  RuntimeDiscoverParams,
  RuntimeListParams,
  RuntimeSessionSummary,
  RuntimeSystem,
  SessionFocusParams,
  SessionFocusResult
} from '../../shared/session-runtime-types'
import { RUNTIME_SYSTEMS } from '../../shared/session-runtime-types'
import { startSpan } from '../observability/tracer'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { scanLocalAiVaultSessions } from './ai-vault'
import { readFreshAgentSessionIdentity } from './session-runtime-focus'
import { listWorkBuddyRuntimeSessions } from './session-runtime-workbuddy'
import { listAntigravityRuntimeSessions } from './session-runtime-antigravity'

// ---------------------------------------------------------------------------
// Session list mapper
// ---------------------------------------------------------------------------

function mapAiVaultSessions(
  sessions: {
    sessionId: string
    title: string
    cwd: string | null
    branch: string | null
    model: string | null
    modifiedAt: string
    createdAt: string | null
    messageCount: number
    totalTokens: number
  }[]
): RuntimeSessionEntry[] {
  return sessions.map((s) => ({
    session_id: s.sessionId,
    title: s.title,
    cwd: s.cwd,
    branch: s.branch,
    model: s.model,
    modified_at: s.modifiedAt,
    created_at: s.createdAt,
    message_count: s.messageCount,
    total_tokens: s.totalTokens
  }))
}

const PROCESS_INSTANCE_SYSTEMS = new Set<RuntimeSystem>(['hermes', 'openclaw'])

/**
 * Hermes and OpenClaw do not provide a stable human-readable agent name. Their
 * live process is therefore the discoverable identity. This is intentionally a
 * read-only snapshot: a process row is not promoted to a durable Studio
 * session, and it disappears on the next refresh after the process exits.
 */
async function listProcessInstanceSessions(system: RuntimeSystem): Promise<RuntimeSessionEntry[]> {
  if (!PROCESS_INSTANCE_SYSTEMS.has(system)) {
    return []
  }
  try {
    const rows = await getFreshProcessTableSnapshot()
    return rows
      .map((row) => ({
        row,
        recognized: recognizeAgentProcessFromCommandLine(row.command, {
          includeHeadlessOneShot: true
        })
      }))
      .filter(({ recognized }) => recognized?.agent === system)
      .map(({ row, recognized }) => ({
        session_id: `process:${system}:${row.pid}:${row.ppid}`,
        title: `${system === 'hermes' ? 'Hermes' : 'OpenClaw'} 进程 · PID ${row.pid}`,
        cwd: null,
        branch: null,
        model: null,
        modified_at: new Date().toISOString(),
        created_at: null,
        message_count: 0,
        total_tokens: 0,
        status: 'running',
        process_id: row.pid,
        process_name: recognized?.processName ?? system,
        process_command: row.command,
        transport: 'process'
      }))
  } catch {
    // Process inspection is an optional discovery source. A denied or timed
    // out ps scan must not hide the provider-backed transcript list.
    return []
  }
}

// ---------------------------------------------------------------------------
// Capabilities (30-second cache)
// ---------------------------------------------------------------------------

function buildCapabilities(): RuntimeCapabilities {
  const caps = Object.fromEntries(
    RUNTIME_SYSTEMS.map((s) => [
      s,
      {
        status: 'implementation_verified' as const,
        capabilities: ['discover', 'list'] as string[],
        transport: [] as string[],
        acp: false,
        native: true,
        evidence: [] as string[],
        unblock_trigger: null
      }
    ])
  )
  return caps as RuntimeCapabilities
}

let _cachedCapabilities: { value: RuntimeCapabilities; expiresAt: number } | null = null

async function getCachedCapabilities(): Promise<RuntimeCapabilities> {
  if (_cachedCapabilities && _cachedCapabilities.expiresAt > Date.now()) {
    return _cachedCapabilities.value
  }
  const value = buildCapabilities()
  _cachedCapabilities = { value, expiresAt: Date.now() + 30_000 }
  return value
}

// ---------------------------------------------------------------------------
// Per-system list
// ---------------------------------------------------------------------------

async function listSystemSessions(
  system: RuntimeSystem,
  params: RuntimeListParams = {}
): Promise<RuntimeSessionSummary> {
  try {
    if (system === 'workbuddy') {
      return {
        ...okListSummary(system, await listWorkBuddyRuntimeSessions(params)),
        list_mode: 'snapshot'
      }
    }
    if (system === 'antigravity') {
      return {
        ...okListSummary(system, await listAntigravityRuntimeSessions(params)),
        list_mode: 'snapshot'
      }
    }
    const limit = params.limit ?? 100
    // The shared aiVault scanner already owns a 15-second cache. Do not force a
    // full transcript rescan for every system pane refresh; `since` lets the
    // renderer ask for only entries newer than its last per-system watermark.
    const result = await scanLocalAiVaultSessions({ limit, agents: [system], force: false })

    const issues = result.issues
    if (issues.length > 0) {
      return errorSummary(system, issues.map((i) => i.message).join('; '))
    }

    const sinceMs = params.since ? Date.parse(params.since) : Number.NaN
    const sessions = result.sessions.filter(
      (s) =>
        s.agent === system && (!Number.isFinite(sinceMs) || Date.parse(s.modifiedAt) >= sinceMs)
    )

    const entries = [
      ...mapAiVaultSessions(sessions),
      ...(await listProcessInstanceSessions(system))
    ]
    return okListSummary(system, entries)
  } catch (err) {
    return errorSummary(system, err instanceof Error ? err.message : String(err))
  }
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------

export function registerSessionRuntimeHandlers(runtime?: OrcaRuntimeService): void {
  // Some existing main-process unit tests intentionally provide a partial
  // Electron mock without ipcMain. Keep the optional Studio projection bridge
  // from making the unrelated core-handler registration fail in that context;
  // the real Electron main process always supplies ipcMain.
  if (!('ipcMain' in electron) || !electron.ipcMain?.handle) {
    return
  }
  const { ipcMain } = electron

  ipcMain.handle(
    'sessionRuntime:discover',
    async (
      _event: IpcMainInvokeEvent,
      _params?: RuntimeDiscoverParams
    ): Promise<RuntimeSessionSummary> => {
      try {
        const identities = RUNTIME_SYSTEMS.map((s) => ({
          system: s as RuntimeSystem,
          agent_id: null,
          transport: null,
          registry_identity: null
        }))
        return {
          ok: true,
          run_id: null,
          session_id: null,
          system: null,
          agent_id: null,
          transport: null,
          capability_status: 'implementation_verified',
          correlation_id: `runtime-discover:${Date.now()}`,
          sessions: [],
          identities
        }
      } catch (err) {
        return errorSummary(null, err instanceof Error ? err.message : String(err))
      }
    }
  )

  ipcMain.handle(
    'sessionRuntime:list',
    async (
      _event: IpcMainInvokeEvent,
      system: RuntimeSystem,
      params?: RuntimeListParams
    ): Promise<RuntimeSessionSummary> => {
      const span = startSpan('native_chat.session_list', {
        attributes: { source: 'runtime', agent: system }
      })
      if (!RUNTIME_SYSTEMS.includes(system)) {
        span.setAttribute('result', 'rejected')
        span.end()
        return errorSummary(system, `Unknown system: ${system}`)
      }
      try {
        const result = await listSystemSessions(system, params ?? {})
        span.setAttribute('result', result.ok ? 'ok' : 'failed')
        span.setAttribute('session_count', result.sessions?.length ?? 0)
        span.end()
        return result
      } catch (error) {
        span.setAttribute('error_code', 'native_chat_session_list_failed')
        span.fail('native_chat_session_list_failed')
        throw error
      }
    }
  )

  ipcMain.handle('sessionRuntime:capabilities', async (): Promise<RuntimeCapabilities> => {
    return getCachedCapabilities()
  })

  ipcMain.handle('sessionRuntime:systems', async (): Promise<readonly string[]> => {
    return RUNTIME_SYSTEMS
  })

  // Phase 2A: focus a session from the unified session list.
  // Maps a StudioSessionBinding paneKey to Orca's live PTY handle and calls
  // runtime.focusTerminal so Orca reveals + focuses the pane. The pane key is
  // not itself a runtime handle: resolveTerminalPane is the authoritative
  // main-process mapping between the renderer-safe binding ref and the PTY.
  ipcMain.handle(
    'sessionRuntime:focus',
    async (_event: IpcMainInvokeEvent, params: SessionFocusParams): Promise<SessionFocusResult> => {
      if (!runtime) {
        return {
          ok: false,
          error: 'orca_runtime_unavailable',
          message: 'Orca runtime service is not available.',
          unblockTrigger: 'Ensure Orca is running with an active local session.'
        }
      }
      const { paneKey, source, system, sessionId } = params

      if (paneKey) {
        const identityMatches = (): boolean => {
          const current = readFreshAgentSessionIdentity(runtime, paneKey)
          return current?.agentType === system && current.providerSessionId === sessionId
        }
        if (!system || !sessionId || !identityMatches()) {
          return {
            ok: false,
            error: 'session_identity_changed',
            message: 'The live pane is no longer bound to the requested provider session.',
            unblockTrigger: 'Refresh session history and open the current live session instead.'
          }
        }
        // Resolve paneKey → runtime handle before invoking focusTerminal.
        try {
          const resolved = runtime.resolveTerminalPane(paneKey)
          const result = (await runtime.focusTerminal(resolved.handle)) as {
            handle: string
            tabId: string
            worktreeId: string
          }
          if (!identityMatches()) {
            return {
              ok: false,
              error: 'session_identity_changed',
              message: 'The live pane changed provider session while focus was in progress.',
              unblockTrigger: 'Refresh session history and open the current live session instead.'
            }
          }
          return {
            ok: true,
            handle: result.handle,
            tabId: result.tabId,
            worktreeId: result.worktreeId
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg === 'terminal_exited') {
            return {
              ok: false,
              error: 'session_exited',
              message: 'The session terminal has already exited.',
              unblockTrigger: 'This session can no longer be focused. Restart from the Tasks view.'
            }
          }
          return { ok: false, error: 'focus_failed', message: msg, unblockTrigger: msg }
        }
      }

      // No pane key means the renderer has no authoritative live-pane mapping.
      // tabId alone is intentionally insufficient: Orca's focusTerminal API
      // accepts a runtime handle, and guessing from a UI tab id would focus the
      // wrong surface or silently fail.
      const reason =
        source === 'running'
          ? 'missing_pane_key'
          : source === 'external_discovered'
            ? 'external_session_requires_prompt'
            : source === 'archived'
              ? 'archived_session_not_resumable'
              : source === 'task_ephemeral'
                ? 'ephemeral_session_not_resumable'
                : 'session_not_in_live_pane'
      return {
        ok: false,
        error: reason,
        message: `Cannot focus a ${source} session without a live terminal pane key.`,
        unblockTrigger:
          source === 'running'
            ? 'The session must be open in a terminal pane.'
            : source === 'external_discovered'
              ? 'Open this session manually first, then use Focus from the session list.'
              : 'Start a new session from the Tasks view.'
      }
    }
  )
}
