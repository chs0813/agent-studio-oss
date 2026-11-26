import { refreshNativeToolSet } from './studio-session-tool-binding'
import type { StudioMcpResolver } from '../../shared/studio-mcp'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  NativeSessionBinding,
  NativeSessionHostPolicyFacts
} from '../../shared/native-session-adapter-types'
import { GROK_GENERAL_PERMISSION_OUTCOME } from './grok-acp-server-request'
import { normalizeGrokSessionModel, resolveGrokSessionCwd } from './grok-session-cwd'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type { AcpSessionSelectionMemory } from './acp-session-selection-memory'

/** A read-only sandbox keeps Grok on its default permission mode and hides the choice. */
export function lockGrokReadOnlyPermission(
  snapshot: NativeSessionControlsSnapshot,
  sandboxProfile: 'read-only' | undefined
): void {
  const permission =
    sandboxProfile === 'read-only'
      ? snapshot.options.find((option) => option.id === 'permissionMode')
      : undefined
  if (permission?.kind.type === 'select') {
    permission.kind.currentValue = 'default'
    permission.settable = false
  }
}

export const GROK_PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions',
  'plan'
] as const

export type GrokAcpOptions = {
  resolveMcpServers?: StudioMcpResolver
  permissionMode?: string
  /** A UI selection restored through ACP after loading the original durable session. */
  sessionModel?: string
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  /** Tools for a session no Room bound any to: the Agent's own session. */
  resolveTools?: (binding: NativeSessionBinding) => NativeSessionToolSet | undefined
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext | null,
    turnId: string
  ) => void
  command?: string
  sandboxProfile?: 'read-only'
  /** Permission, model and effort last set on each session, put back after a restart. */
  selections?: AcpSessionSelectionMemory
  spawnProcess?: NativeSessionSpawn
  requestTimeoutMs?: number
  cwd?: string
  /** Test/ops override; production resolves the provider-owned session summary. */
  resolveSessionCwd?: (sessionId: string) => string | null
  /** Test seam; production reads the provider-owned persisted model selection. */
  resolveSessionModel?: (sessionId: string) => string | null
  /** Test/canary diagnostics receive method names only, never MCP arguments or results. */
  onMcpRequest?: (method: string, id: string | number | null) => void
  onAcpServerRequest?: (method: string) => void
}

export type { AcpJsonRpcFrame as GrokAcpJsonRpcFrame } from './acp-json-rpc-connection'

export function resolveGrokCommand(explicit?: string): string {
  if (explicit) {
    return explicit
  }
  const candidates = [join(homedir(), '.local', 'bin', 'grok'), 'grok']
  return candidates.find((candidate) => candidate === 'grok' || existsSync(candidate)) ?? 'grok'
}

export function grokAcpBindingsMatch(
  left: NativeSessionBinding,
  right: NativeSessionBinding
): boolean {
  return (
    left.sessionId === right.sessionId &&
    (left.managedAgentId ?? null) === (right.managedAgentId ?? null) &&
    (left.agentInstanceId ?? null) === (right.agentInstanceId ?? null) &&
    localPathsEqual(left.cwd ?? null, right.cwd ?? null) &&
    normalizeGrokSessionModel(left.model) === normalizeGrokSessionModel(right.model) &&
    (left.effort ?? null) === (right.effort ?? null)
  )
}

export function grokAcpSessionCwd(binding: NativeSessionBinding, options: GrokAcpOptions): string {
  const explicit = binding.cwd ?? options.cwd
  const sessionId = binding.sessionId.trim()
  if (!sessionId) {
    return explicit ?? process.cwd()
  }
  // Why: Grok stores sessions under a cwd-keyed folder, so session/load must use the cwd the
  // session was created in. After a workspace move the new directory reaches the agent via
  // grokSessionWorkspacePrompt instead of the ACP cwd (sandbox is read-only or off, not cwd-bound).
  const persisted = (options.resolveSessionCwd ?? resolveGrokSessionCwd)(sessionId)
  const cwd = persisted ?? explicit
  if (!cwd) {
    throw new Error('Grok ACP session cwd unavailable')
  }
  return cwd
}

/** Directory the Studio binding assigns as the working folder (may differ from the load cwd). */
export function grokAcpWorkspaceCwd(
  binding: NativeSessionBinding,
  options: GrokAcpOptions
): string {
  return binding.cwd ?? options.cwd ?? grokAcpSessionCwd(binding, options)
}

/** Keep the bound directory visible even when native setup tools operate in another project. */
export function grokSessionWorkspacePrompt(cwd: string, text: string): string {
  return (
    `${text}\n\nStudio session working directory: ${JSON.stringify(cwd)}.\n` +
    'Resolve relative paths here. Save outputs requested in the current directory here, ' +
    'using this directory explicitly if a setup or context tool selected another directory. ' +
    'Do not substitute a system project or generic temporary directory for this workspace. ' +
    'Other paths explicitly requested by the user retain their existing permissions.'
  )
}
import { localPathsEqual } from '../local-path-identity'

export function rememberGrokTools(
  toolSets: Map<string, NativeSessionToolSet>,
  binding: NativeSessionBinding,
  tools: NativeSessionToolSet | undefined,
  busy: boolean
): void {
  if (!tools) {
    return
  }
  const existing = toolSets.get(binding.sessionId)
  if (existing && existing !== tools) {
    if (busy) {
      throw new Error('native_session_busy')
    }
    if (refreshNativeToolSet(existing, binding) !== tools) {
      throw new Error('native_tool_binding_conflict')
    }
  }
  toolSets.set(binding.sessionId, tools)
}

/** What the host enforces around a Grok session: its general approval and Room tool bridge. */
export function grokAcpHostPolicy(options: GrokAcpOptions): NativeSessionHostPolicyFacts {
  return {
    generalApproval: GROK_GENERAL_PERMISSION_OUTCOME,
    toolBridge: 'room-namespace',
    sandboxOverride: options.sandboxProfile ?? null
  }
}
