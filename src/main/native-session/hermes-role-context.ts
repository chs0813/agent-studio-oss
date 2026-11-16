import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { HermesGatewayOptions } from './hermes-gateway-options'

export function recordHermesCompletedRoleContext(
  contexts: Map<string, { binding: NativeSessionBinding; context: ManagedAgentRoleContext }>,
  event: NativeSessionEvent,
  owner: Pick<HermesGatewayOptions, 'recordRoleContext'>
): void {
  const entry = contexts.get(event.binding.sessionId)
  const state = event.lifecycle?.state
  if (entry && state && state !== 'working') {
    contexts.delete(event.binding.sessionId)
    if (state === 'completed' && event.message?.role === 'assistant' && event.lifecycle?.turnId) {
      try {
        owner.recordRoleContext?.(entry.binding, entry.context, event.lifecycle.turnId)
      } catch {
        console.warn('Hermes completed role context could not be recorded')
      }
    }
  }
}
