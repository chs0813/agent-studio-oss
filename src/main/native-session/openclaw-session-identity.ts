import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import { resolveOpenClawSqliteSessionKeyByProviderId } from './openclaw-sqlite-store'

/** Resolve an older provider UUID only through the current OpenClaw SQLite authority. */
export async function resolveOpenClawGatewayKeyForProviderSessionId(
  providerSessionId: string,
  agentsDir = join(homedir(), '.openclaw', 'agents')
): Promise<{ sessionId: string } | null> {
  const normalized = providerSessionId.trim()
  if (!normalized || isDurableOpenClawGatewaySessionKey(normalized)) {
    return null
  }
  const sessionId = resolveOpenClawSqliteSessionKeyByProviderId(dirname(agentsDir), normalized)
  return sessionId ? { sessionId } : null
}

/** Canonicalize every OpenClaw native-session entry point before ACP sees it. */
export async function resolveOpenClawNativeSessionBinding(
  binding: NativeSessionBinding,
  agentsDir?: string
): Promise<NativeSessionBinding> {
  if (binding.agent !== 'openclaw' || isDurableOpenClawGatewaySessionKey(binding.sessionId)) {
    return binding
  }
  const resolved = await resolveOpenClawGatewayKeyForProviderSessionId(binding.sessionId, agentsDir)
  return resolved ? { ...binding, sessionId: resolved.sessionId } : binding
}
