import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { hasUnsafeProviderSessionIdChars } from '../../shared/agent-session-resume'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'

export type OpenClawAcpOptions = {
  command?: string
  /** Optional state root for isolated tests or an explicitly configured store. */
  stateDir?: string
  spawnProcess?: NativeSessionSpawn
  requestTimeoutMs?: number
  cwd?: string
  patchSessionModel?: OpenClawSessionModelPatcher
  /** Optional legacy writer; private-chat and Room callers own their bindings. */
  onSessionCreated?: (binding: NativeSessionBinding) => void
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext,
    turnId: string
  ) => void
}

export type OpenClawSessionModelPatch = {
  command: string
  argsPrefix?: readonly string[]
  cwd: string
  sessionKey: string
  model: string
  timeoutMs: number
}

export type OpenClawSessionModelReport = {
  model: string | null
  modelProvider: string | null
}

export type OpenClawSessionModelPatcher = (
  patch: OpenClawSessionModelPatch
) => Promise<void | OpenClawSessionModelReport>

export type JsonRpcFrame = {
  id?: string | number
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { message?: string; code?: string | number; data?: unknown }
}

/** Preserve the ACP server's bounded diagnostic detail. In particular,
 * `Internal error` alone cannot distinguish a missing, never-materialized
 * Gateway key from an authentication or transport failure. */
export function openClawAcpErrorMessage(error: JsonRpcFrame['error']): string {
  const message = error?.message ?? 'OpenClaw ACP request failed'
  const details =
    error?.data &&
    typeof error.data === 'object' &&
    typeof (error.data as { details?: unknown }).details === 'string'
      ? (error.data as { details: string }).details.trim()
      : ''
  return details && details !== message ? `${message}: ${details}` : message
}

export type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export type ActivePrompt = {
  binding: NativeSessionBinding
  turnId: string
  providerTurnId?: string
  assistantText: string
  aborted: boolean
  /** Agent work after a Studio prompt settled; no Studio request owns it. */
  continuation?: true
  /** The continuation's first row, marked as the start of an agent round. */
  roundStartId?: string
}

export function providerTurnIdFromSessionUpdate(
  params: Record<string, unknown> | undefined
): string | null {
  const value = params?.runId
  if (typeof value !== 'string') {
    return null
  }
  const normalized = value.trim()
  return normalized && normalized.length <= 200 && !hasUnsafeProviderSessionIdChars(normalized)
    ? normalized
    : null
}

export function resolveOpenClawCommand(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.OPENCLAW_COMMAND,
    join(homedir(), '.local', 'bin', 'openclaw'),
    join(homedir(), '.npm-global', 'bin', 'openclaw'),
    '/opt/homebrew/bin/openclaw',
    'openclaw'
  ]
  return (
    candidates.find(
      (candidate) => candidate && (candidate === 'openclaw' || existsSync(candidate))
    ) ?? 'openclaw'
  )
}

export type OpenClawLaunch = {
  command: string
  argsPrefix: readonly string[]
}

/**
 * Prefer OpenClaw's installed service wrapper in production: it is the
 * canonical boundary that imports secret refs and pins the supported Node
 * runtime without copying credentials into Studio.
 */
export function resolveOpenClawLaunch(
  explicit?: string,
  serviceEnvDir = join(homedir(), '.openclaw', 'service-env')
): OpenClawLaunch {
  const configured = explicit?.trim() || process.env.OPENCLAW_COMMAND?.trim()
  if (configured) {
    return { command: configured, argsPrefix: [] }
  }
  const envWrapper = join(serviceEnvDir, 'ai.openclaw.gateway-env-wrapper.sh')
  const envFile = join(serviceEnvDir, 'ai.openclaw.gateway.env')
  const secretsWrapper = join(serviceEnvDir, 'agent-secrets-wrapper.sh')
  if ([envWrapper, envFile, secretsWrapper].every((candidate) => existsSync(candidate))) {
    return {
      command: envWrapper,
      argsPrefix: [envFile, secretsWrapper]
    }
  }
  return { command: resolveOpenClawCommand(), argsPrefix: [] }
}

export function textFromValue(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(textFromValue).filter(Boolean).join('')
  }
  if (!value || typeof value !== 'object') {
    return ''
  }
  const record = value as Record<string, unknown>
  return textFromValue(record.text ?? record.content ?? record.value)
}

export function message(
  id: string,
  role: NativeChatMessage['role'],
  text: string
): NativeChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text }],
    timestamp: Date.now(),
    source: 'hook'
  }
}

export function sessionUpdateText(params: Record<string, unknown> | undefined): {
  text: string
  replace: boolean
  role: NativeChatMessage['role'] | null
} {
  const nestedUpdate = params?.update ?? params?.sessionUpdate
  const update =
    nestedUpdate && typeof nestedUpdate === 'object'
      ? (nestedUpdate as Record<string, unknown>)
      : params
  if (!update || typeof update !== 'object') {
    return { text: '', replace: false, role: null }
  }
  const kind = String(update.sessionUpdate ?? update.type ?? '')
  if (
    kind !== 'agent_message_chunk' &&
    kind !== 'agent_message' &&
    kind !== 'assistant_message_chunk' &&
    kind !== 'user_message_chunk' &&
    kind !== 'user_message' &&
    kind !== 'text'
  ) {
    return { text: '', replace: false, role: null }
  }
  const content = update.content ?? update.message ?? update.text
  const role: NativeChatMessage['role'] =
    kind === 'user_message_chunk' || kind === 'user_message' ? 'user' : 'assistant'
  return {
    text: textFromValue(content),
    replace: kind === 'agent_message',
    role
  }
}

export type OpenClawAcpEventEmitter = (event: NativeSessionEvent) => void
