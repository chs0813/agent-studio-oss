import {
  RoomV2MemberSchema,
  RoomV2Schema,
  type RoomV2,
  type RoomV2Member
} from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import { assertRoomExists, readJson, readJsonList, type JsonRow } from './room-v2-record-utils'
import { readMembership } from './room-v2-membership'

export class RoomV2CoreStore {
  constructor(private readonly db: RoomV2Database) {}

  createRoom(input: unknown): { room: RoomV2; replayed: boolean } {
    const room = RoomV2Schema.parse(input)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = this.insertRoom(room)
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  getRoom(roomId: string): RoomV2 | null {
    return readJson(
      this.db,
      'SELECT room_json AS value_json FROM rooms WHERE room_id = ?',
      [roomId],
      RoomV2Schema
    )
  }

  getRoomByIdempotencyKey(idempotencyKey: string): RoomV2 | null {
    return readJson(
      this.db,
      'SELECT room_json AS value_json FROM rooms WHERE idempotency_key = ?',
      [idempotencyKey],
      RoomV2Schema
    )
  }

  listRooms(): RoomV2[] {
    return readJsonList(
      this.db,
      'SELECT room_json AS value_json FROM rooms ORDER BY updated_at DESC, room_id',
      [],
      RoomV2Schema
    )
  }

  updateRoom(input: unknown): RoomV2 {
    const room = RoomV2Schema.parse(input)
    const existing = this.getRoom(room.id)
    if (!existing) {
      throw new Error('room_not_found')
    }
    if (
      existing.idempotencyKey !== room.idempotencyKey ||
      existing.kind !== room.kind ||
      JSON.stringify(existing.createdBy) !== JSON.stringify(room.createdBy) ||
      existing.createdAt !== room.createdAt ||
      existing.legacyWorkspaceId !== room.legacyWorkspaceId
    ) {
      throw new Error('room_immutable_identity_changed')
    }
    this.db
      .prepare(
        `UPDATE rooms SET status = ?, room_json = ?, updated_at = ?
         WHERE room_id = ?`
      )
      .run(room.status, JSON.stringify(room), room.updatedAt, room.id)
    return room
  }

  putMember(input: unknown): RoomV2Member {
    const parsed = RoomV2MemberSchema.parse(input)
    this.db.exec('SAVEPOINT room_member_write')
    try {
      const previous = readMembership(this.db, parsed.roomId, parsed.agentId)
      const epoch =
        (previous?.membershipEpoch ?? 0) + (previous && previous.status !== parsed.status ? 1 : 0)
      const { membershipEpoch: _ignored, ...fields } = parsed
      const member = { ...fields, ...(epoch > 0 ? { membershipEpoch: epoch } : {}) }
      this.writeMember(member)
      this.db.exec('RELEASE room_member_write')
      return member
    } catch (error) {
      this.db.exec('ROLLBACK TO room_member_write')
      this.db.exec('RELEASE room_member_write')
      throw error
    }
  }

  private writeMember(member: RoomV2Member): void {
    assertRoomExists(this.db, member.roomId)
    this.db
      .prepare(
        `INSERT INTO room_members(room_id, agent_id, status, member_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(room_id, agent_id) DO UPDATE SET
           status = excluded.status, member_json = excluded.member_json`
      )
      .run(member.roomId, member.agentId, member.status, JSON.stringify(member))
  }

  listMembers(roomId: string): RoomV2Member[] {
    return readJsonList(
      this.db,
      `SELECT member_json AS value_json FROM room_members
       WHERE room_id = ? ORDER BY agent_id`,
      [roomId],
      RoomV2MemberSchema
    )
  }

  insertRoom(room: RoomV2): { room: RoomV2; replayed: boolean } {
    const row = this.db
      .prepare(
        `SELECT room_json AS value_json FROM rooms
         WHERE room_id = ? OR idempotency_key = ? LIMIT 1`
      )
      .get(room.id, room.idempotencyKey) as JsonRow | undefined
    if (row) {
      const existing = RoomV2Schema.parse(JSON.parse(row.value_json))
      if (JSON.stringify(existing) !== JSON.stringify(room)) {
        throw new Error('room_idempotency_conflict')
      }
      return { room: existing, replayed: true }
    }
    this.db
      .prepare(
        `INSERT INTO rooms(
           room_id, idempotency_key, kind, status, room_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        room.id,
        room.idempotencyKey,
        room.kind,
        room.status,
        JSON.stringify(room),
        room.createdAt,
        room.updatedAt
      )
    return { room, replayed: false }
  }

  insertImportedRoom(room: RoomV2): { room: RoomV2; replayed: boolean } {
    const existing = this.getRoom(room.id)
    if (!existing) {
      return this.insertRoom(room)
    }
    if (
      existing.idempotencyKey !== room.idempotencyKey ||
      existing.legacyWorkspaceId !== room.legacyWorkspaceId ||
      !room.legacyWorkspaceId
    ) {
      throw new Error('room_legacy_room_identity_conflict')
    }
    return { room: existing, replayed: true }
  }

  insertMember(member: RoomV2Member): void {
    assertRoomExists(this.db, member.roomId)
    const row = this.db
      .prepare(
        `SELECT member_json AS value_json FROM room_members
         WHERE room_id = ? AND agent_id = ?`
      )
      .get(member.roomId, member.agentId) as JsonRow | undefined
    if (row) {
      const existing = RoomV2MemberSchema.parse(JSON.parse(row.value_json))
      if (JSON.stringify(existing) !== JSON.stringify(member)) {
        throw new Error('room_member_identity_conflict')
      }
      return
    }
    this.db
      .prepare(
        'INSERT INTO room_members(room_id, agent_id, status, member_json) VALUES (?, ?, ?, ?)'
      )
      .run(member.roomId, member.agentId, member.status, JSON.stringify(member))
  }

  insertImportedMember(member: RoomV2Member): void {
    const existing = readJson(
      this.db,
      `SELECT member_json AS value_json FROM room_members
       WHERE room_id = ? AND agent_id = ?`,
      [member.roomId, member.agentId],
      RoomV2MemberSchema
    )
    if (!existing) {
      this.insertMember(member)
      return
    }
    if (existing.role !== member.role || existing.status !== member.status) {
      throw new Error('room_legacy_member_identity_conflict')
    }
  }
}
