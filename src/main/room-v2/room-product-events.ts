import type { RoomV2EventDraft } from '../../shared/room-v2-types'
import { ROOM_LOCAL_OPERATOR_ID as LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'

export function systemEvent(
  createId: (prefix: string) => string,
  roomId: string,
  correlationId: string,
  body: string,
  createdAt: string,
  idempotencyKey = createId('room-idempotency'),
  intentHash?: string
): RoomV2EventDraft {
  return {
    schemaVersion: 2,
    id: createId('room-event'),
    roomId,
    idempotencyKey,
    type: 'system',
    actor: { kind: 'operator', id: LOCAL_OPERATOR_ID },
    ...(intentHash ? { intentHash } : {}),
    correlationId,
    body,
    createdAt
  }
}

export function memberEvent(
  createId: (prefix: string) => string,
  roomId: string,
  agentId: string,
  type: 'member_added' | 'member_removed',
  correlationId: string,
  createdAt: string,
  idempotencyKey = createId('room-idempotency'),
  intentHash?: string
): RoomV2EventDraft {
  return {
    schemaVersion: 2,
    id: createId('room-event'),
    roomId,
    idempotencyKey,
    type,
    actor: { kind: 'operator', id: LOCAL_OPERATOR_ID },
    subjectAgentId: agentId,
    ...(intentHash ? { intentHash } : {}),
    correlationId,
    createdAt
  }
}
