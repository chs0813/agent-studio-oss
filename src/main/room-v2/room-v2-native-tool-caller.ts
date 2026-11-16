import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import { isDeepStrictEqual } from 'node:util'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type {
  ActiveRoomDelivery,
  RoomNativeDeliveryDependencies
} from './room-v2-native-delivery-types'

export async function resolveRoomNativeToolCaller(
  active: Map<string, ActiveRoomDelivery>,
  deps: RoomNativeDeliveryDependencies,
  roomId: string,
  agentId: string,
  request: NativeSessionToolRequest
) {
  const delivery = [...active.values()].find(
    (entry) =>
      entry.event.roomId === roomId &&
      entry.request.targetAgentId === agentId &&
      entry.opened.binding.agent === request.binding.agent &&
      entry.opened.binding.sessionId === request.binding.sessionId &&
      request.binding.managedAgentId === agentId
  )
  if (!delivery) {
    throw new Error('room_agent_tool_turn_denied')
  }
  const binding = deps.repository.getConversationBinding(roomId, agentId, delivery.event)
  const claim = deps.repository.getConversationCreation(roomId, agentId, delivery.event)
  const turnId = request.turnId
  const isCurrent = () => {
    try {
      if (
        !request.isCurrent() ||
        active.get(delivery.request.wakeId) !== delivery ||
        delivery.turn.turnId !== turnId ||
        request.turnId !== turnId
      ) {
        return false
      }
      deps.conversations.forEvent(delivery.event).assertCurrent(roomId, agentId, delivery.opened)
      const current = deps.repository.getConversationBinding(roomId, agentId, delivery.event)
      const receipt = deps.kernel.getWakeReceipt(delivery.request.wakeId)
      return (
        !!binding &&
        !!current &&
        !!claim &&
        current.capabilityEpoch === binding.capabilityEpoch &&
        (current.membershipEpoch ?? 0) === (binding.membershipEpoch ?? 0) &&
        isDeepStrictEqual(
          deps.repository.getConversationCreation(roomId, agentId, delivery.event),
          claim
        ) &&
        request.binding.agent === delivery.opened.binding.agent &&
        request.binding.sessionId === delivery.opened.binding.sessionId &&
        request.binding.managedAgentId === agentId &&
        receipt?.wakeId === delivery.request.wakeId &&
        receipt.targetAgentId === agentId &&
        receipt.attempt === 1 &&
        receipt.state === 'running' &&
        !receipt.coalescedWakeId &&
        receipt.executionRef?.transport === 'native_session' &&
        receipt.executionRef.runtimeId === delivery.opened.runtimeSessionId &&
        receipt.executionRef.sessionId === delivery.opened.binding.sessionId &&
        receipt.executionRef.turnId === turnId
      )
    } catch {
      return false
    }
  }
  // A server request can arrive in the same stdout chunk as turn/start's response.
  await delivery.turn.ready
  if (!isCurrent()) {
    throw new Error('room_agent_tool_turn_denied')
  }
  const saved = deps.repository.getConversationBinding(roomId, agentId, delivery.event)!
  const caller: RoomV2AgentCaller = {
    roomId,
    agentId,
    sessionRef: saved.sessionRef,
    provider: saved.provider,
    membershipEpoch: saved.membershipEpoch ?? 0
  }
  return {
    ...(delivery.permissions ? { permissionContext: delivery.permissions } : {}),
    caller,
    reviewAuthorization: claim?.context.ownerRef
      ? {
          roomId,
          agentId,
          provider: saved.provider,
          sessionId: saved.sessionRef,
          turnId,
          callId: request.callId,
          wakeId: delivery.request.wakeId,
          eventId: delivery.event.id,
          membershipEpoch: saved.membershipEpoch ?? 0,
          capabilityEpoch: saved.capabilityEpoch,
          claimId: claim.claimId,
          ownerRef: claim.context.ownerRef
        }
      : null,
    event: delivery.event,
    seenSequence: Math.max(saved.lastDeliveredSequence, delivery.event.sequence),
    isCurrent
  }
}
