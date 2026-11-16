import { RoomV2MemberSchema } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import { readJson } from './room-v2-record-utils'

/** Authoritative generation comes from the persisted member, never an IPC selector. */
export function readMembership(db: RoomV2Database, roomId: string, agentId: string) {
  return readJson(
    db,
    'SELECT member_json AS value_json FROM room_members WHERE room_id = ? AND agent_id = ?',
    [roomId, agentId],
    RoomV2MemberSchema
  )
}

export function assertMembershipEpoch(
  db: RoomV2Database,
  roomId: string,
  agentId: string,
  epoch = 0
): void {
  const member = readMembership(db, roomId, agentId)
  if (!member || (member.membershipEpoch ?? 0) !== epoch) {
    throw new Error('room_membership_generation_changed')
  }
}
