import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2AppendMessageRequest } from '../../shared/room-v2-api-types'
import type { RoomV2EventDraft, RoomV2Member } from '../../shared/room-v2-types'

type Context = {
  agents: readonly ManagedAgentInstance[]
  members: readonly RoomV2Member[]
  intentHash: string
  createdAt: string
  createId: (prefix: string) => string
}

/** Text mentions alone are not execution intent. A target is explicit and part of the hash. */
export function operatorMessageEvent(
  request: RoomV2AppendMessageRequest,
  context: Context
): RoomV2EventDraft {
  if (request.targetAgentId && request.targetAgentIds) {
    throw new Error('room_message_target_ambiguous')
  }
  const targets = request.targetAgentIds ?? (request.targetAgentId ? [request.targetAgentId] : [])
  if (
    targets.some((target) => context.agents.some((agent) => agent.id === target && agent.disabled))
  ) {
    throw new Error('managed_agent_disabled')
  }
  if (
    targets.some(
      (target) =>
        context.agents.filter((agent) => agent.id === target).length !== 1 ||
        !context.members.some((member) => member.agentId === target && member.status === 'active')
    )
  ) {
    throw new Error('room_message_target_unavailable')
  }
  return {
    schemaVersion: 2,
    id: context.createId('room-event'),
    roomId: request.roomId,
    idempotencyKey: request.idempotencyKey,
    type: 'message',
    actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
    intentHash: context.intentHash,
    correlationId: context.createId('room-correlation'),
    body: request.body,
    ...(request.targetAgentId ? { subjectAgentId: request.targetAgentId } : {}),
    ...(request.targetAgentIds ? { targetAgentIds: request.targetAgentIds } : {}),
    createdAt: context.createdAt
  }
}
