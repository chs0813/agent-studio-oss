import { hasUnsafeProviderSessionIdChars } from './agent-session-resume'
import type { NativeSessionBinding } from './native-session-adapter-types'

const DURABLE_OPENCLAW_GATEWAY_KEY = /^agent:[^:\s]+:.+$/u
const STUDIO_MANAGED_OPENCLAW_GATEWAY_KEY =
  /^agent:[^:\s]+:studio-(?:managed-agent-|room-)[A-Za-z0-9_-]+$/u
const DISPOSABLE_OPENCLAW_PREFIXES = ['acp:', 'acp-bridge:']

export function isOpenClawAgentId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(value)
}

/** Gateway-owned conversation keys survive restart. Isolated ACP bridge ids do not. */
export function isDurableOpenClawGatewaySessionKey(value: string): boolean {
  const trimmed = value.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > 512 ||
    DISPOSABLE_OPENCLAW_PREFIXES.some((prefix) => trimmed.startsWith(prefix)) ||
    hasUnsafeProviderSessionIdChars(trimmed)
  ) {
    return false
  }
  return DURABLE_OPENCLAW_GATEWAY_KEY.test(trimmed)
}

/**
 * Keys minted by Studio for a newly-created OpenClaw Agent. They are the only
 * keys which may be rebound with ACP `session/new` after a strict resume says
 * the Gateway has not materialized the empty conversation yet. User-selected
 * or discovered Gateway sessions must remain strict-resume only.
 */
export function isStudioManagedOpenClawGatewaySessionKey(value: string): boolean {
  return (
    isDurableOpenClawGatewaySessionKey(value) && STUDIO_MANAGED_OPENCLAW_GATEWAY_KEY.test(value)
  )
}

export function mintOpenClawGatewaySessionKey(args: {
  managedAgentId: string
  agentInstanceId?: string | null
  conversationId?: string
}): string {
  const agentId = sanitizeOpenClawKeyPart(args.agentInstanceId, 'main')
  const managedId = sanitizeOpenClawKeyPart(args.managedAgentId, '')
  if (!managedId) {
    throw new Error('OpenClaw session create requires a managedAgentId')
  }
  return args.conversationId
    ? `agent:${agentId}:studio-room-${sanitizeOpenClawKeyPart(args.conversationId, '')}`
    : `agent:${agentId}:studio-${managedId}`
}

export function resolveOpenClawCreateGatewayKey(binding: NativeSessionBinding): string {
  if (isDurableOpenClawGatewaySessionKey(binding.sessionId)) {
    return binding.sessionId
  }
  const managedAgentId = binding.managedAgentId?.trim()
  if (!managedAgentId) {
    throw new Error(
      'OpenClaw session create requires a managedAgentId or durable Gateway session key'
    )
  }
  return mintOpenClawGatewaySessionKey({
    managedAgentId,
    agentInstanceId: binding.agentInstanceId
  })
}

function sanitizeOpenClawKeyPart(value: string | null | undefined, fallback: string): string {
  const sanitized = (value ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
  return sanitized || fallback
}
