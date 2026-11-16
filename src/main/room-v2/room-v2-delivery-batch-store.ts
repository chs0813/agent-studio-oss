import { isDeepStrictEqual } from 'node:util'
import { RoomV2DeliverySchema, type RoomV2Delivery } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import { readJsonList, readJson } from './room-v2-record-utils'

export function readHeldRoomDeliveries(
  db: RoomV2Database,
  includeClosed = false
): RoomV2Delivery[] {
  return readJsonList(
    db,
    `SELECT d.delivery_json AS value_json FROM room_deliveries d
    JOIN rooms r ON r.room_id = d.room_id JOIN room_events e ON e.event_id = d.event_id
    WHERE (r.status = 'active' OR ?) AND (d.status = 'held' OR (d.status = 'pending' AND json_extract(d.delivery_json, '$.batchMemberIds') IS NOT NULL))
      AND json_extract(d.delivery_json, '$.batchDeliveryId') IS NULL
      AND NOT EXISTS (SELECT 1 FROM room_deliveries s WHERE s.event_id = d.event_id
        AND s.agent_id = d.agent_id AND json_extract(s.delivery_json, '$.previousAttemptId') = d.attempt_id)
    ORDER BY e.sequence, d.rowid`,
    [Number(includeClosed)],
    RoomV2DeliverySchema
  )
}

export function createRoomDeliveryBatch(
  db: RoomV2Database,
  domain: RoomV2DomainStore,
  leader: RoomV2Delivery,
  members: readonly RoomV2Delivery[]
): void {
  db.exec('SAVEPOINT room_delivery_batch')
  try {
    const memberIds = members.map((member) => member.id)
    const existing = domain.getDeliveryById(leader.id)
    if (existing) {
      if (!isDeepStrictEqual(existing.batchMemberIds, memberIds)) {
        throw new Error('room_delivery_batch_conflict')
      }
    } else {
      if (
        leader.status !== 'pending' ||
        members.length < 2 ||
        new Set(memberIds).size !== memberIds.length
      ) {
        throw new Error('room_delivery_batch_conflict')
      }
      for (const member of members) {
        if (
          !isDeepStrictEqual(domain.getDeliveryById(member.id), member) ||
          member.status !== 'held' ||
          member.batchDeliveryId ||
          member.roomId !== leader.roomId ||
          member.agentId !== leader.agentId ||
          member.executionState === 'started' ||
          member.nativeTurnId ||
          member.nativeSessionRef
        ) {
          throw new Error('room_delivery_batch_conflict')
        }
        domain.putDelivery({ ...member, batchDeliveryId: leader.id })
      }
      domain.putDelivery({ ...leader, batchMemberIds: memberIds })
    }
    db.exec('RELEASE room_delivery_batch')
  } catch (error) {
    db.exec('ROLLBACK TO room_delivery_batch')
    db.exec('RELEASE room_delivery_batch')
    throw error
  }
}

/** Members follow one execution; late writes from an earlier attempt cannot settle its successor. */
export function settleRoomDeliveryBatch(
  db: RoomV2Database,
  leader: RoomV2Delivery,
  previousBatchId?: string
): void {
  for (const id of leader.batchMemberIds ?? []) {
    const member = readJson(
      db,
      'SELECT delivery_json AS value_json FROM room_deliveries WHERE delivery_id = ?',
      [id],
      RoomV2DeliverySchema
    )
    if (
      !member ||
      (member.batchDeliveryId !== leader.id && member.batchDeliveryId !== previousBatchId)
    ) {
      continue
    }
    const updated = RoomV2DeliverySchema.parse({
      ...member,
      batchDeliveryId: leader.id,
      status: leader.status,
      reason:
        leader.status === 'completed'
          ? 'room_answers_batched'
          : (leader.reason ?? 'room_batch_delivery_in_progress'),
      executionState:
        leader.executionState ?? (leader.nativeTurnId ? 'started' : member.executionState),
      nativeTurnId: leader.nativeTurnId,
      nativeSessionRef: leader.nativeSessionRef,
      quotaResetAt: leader.quotaResetAt,
      quotaIdentity: leader.quotaIdentity,
      updatedAt: leader.updatedAt
    })
    db.prepare(
      'UPDATE room_deliveries SET status = ?, delivery_json = ?, updated_at = ? WHERE delivery_id = ?'
    ).run(updated.status, JSON.stringify(updated), updated.updatedAt, updated.id)
  }
}

export function readUnfollowedHeldRoomDeliveries(
  db: RoomV2Database,
  reason: string
): RoomV2Delivery[] {
  return readJsonList(
    db,
    `SELECT d.delivery_json AS value_json
      FROM room_deliveries AS d JOIN rooms AS r ON r.room_id = d.room_id
      JOIN room_events AS e ON e.event_id = d.event_id
      WHERE r.status = 'active' AND d.status = 'held'
        AND json_extract(d.delivery_json, '$.reason') = ?
        AND json_extract(d.delivery_json, '$.batchDeliveryId') IS NULL
        AND json_extract(d.delivery_json, '$.executionState') IN ('not_started', 'started')
        AND NOT EXISTS (SELECT 1 FROM room_deliveries AS successor
          WHERE successor.event_id = d.event_id AND successor.agent_id = d.agent_id
            AND json_extract(successor.delivery_json, '$.previousAttemptId') = d.attempt_id)
      ORDER BY e.created_at, e.sequence, d.rowid`,
    [reason],
    RoomV2DeliverySchema
  )
}
