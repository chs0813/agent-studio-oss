import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { AgentType } from '../../shared/native-chat-types'

export type NativeSessionSubscriptionIdentity = {
  agent: AgentType
  sessionId: string
  agentInstanceId?: string | null
}

export function nativeSessionSubscriptionMatchesEvent(
  subscription: NativeSessionSubscriptionIdentity,
  event: Pick<NativeSessionEvent, 'binding'>
): boolean {
  return (
    subscription.agent === event.binding.agent &&
    subscription.sessionId === event.binding.sessionId &&
    (subscription.agentInstanceId ?? null) === (event.binding.agentInstanceId ?? null)
  )
}
