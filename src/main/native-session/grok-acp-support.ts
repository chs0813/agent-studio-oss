import { refreshNativeToolSet } from './studio-session-tool-binding'
import type { StudioMcpResolver } from '../../shared/studio-mcp'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { normalizeGrokSessionModel, resolveGrokSessionCwd } from './grok-session-cwd'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'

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
  const persisted = (options.resolveSessionCwd ?? resolveGrokSessionCwd)(sessionId)
  if (explicit && persisted && resolve(explicit) !== resolve(persisted)) {
    throw new Error('Grok ACP session mismatch: persisted cwd differs from binding')
  }
  const cwd = explicit ?? persisted
  if (!cwd) {
    throw new Error('Grok ACP session cwd unavailable')
  }
  return cwd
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
