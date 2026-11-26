import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { isStudioManagedOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'

/** A Studio-made Gateway key whose session OpenClaw never materialized may be created again. */
export function canRecreateUnmaterializedStudioSession(
  binding: NativeSessionBinding,
  error: unknown
): boolean {
  if (!isStudioManagedOpenClawGatewaySessionKey(binding.sessionId)) {
    return false
  }
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes(`No session found: ${binding.sessionId}`) ||
    message.includes(`Session ${binding.sessionId} not found`)
  )
}
