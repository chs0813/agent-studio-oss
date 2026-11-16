import { isDeepStrictEqual } from 'node:util'
import { settleRoomDeliveryBatch } from './room-v2-delivery-batch-store'
import { readJson } from './room-v2-record-utils'
import { z } from 'zod'
import { RoomV2DeliverySchema, type RoomV2Delivery } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'

function writeRoomDelivery(
  db: RoomV2Database,
  delivery: RoomV2Delivery,
  batchMemberIds?: string[]
): RoomV2Delivery {
  const raw = db
    .prepare('SELECT delivery_json AS value_json FROM room_deliveries WHERE delivery_id = ?')
    .get(delivery.id)
  const row = raw === undefined ? undefined : z.object({ value_json: z.string() }).parse(raw)
  if (batchMemberIds && !delivery.batchMemberIds) {
    delivery = { ...delivery, batchMemberIds }
  }
  if (row) {
    const existing = RoomV2DeliverySchema.parse(JSON.parse(row.value_json))
    if (existing.batchDeliveryId && delivery.status !== existing.status) {
      throw new Error('room_delivery_batch_member')
    }
    if (
      existing.eventId !== delivery.eventId ||
      existing.roomId !== delivery.roomId ||
      existing.agentId !== delivery.agentId ||
      existing.attemptId !== delivery.attemptId ||
      (existing.batchDeliveryId &&
        delivery.batchDeliveryId !== undefined &&
        delivery.batchDeliveryId !== existing.batchDeliveryId) ||
      (existing.batchMemberIds &&
        delivery.batchMemberIds &&
        !isDeepStrictEqual(existing.batchMemberIds, delivery.batchMemberIds)) ||
      (delivery.previousAttemptId !== undefined &&
        existing.previousAttemptId !== delivery.previousAttemptId) ||
      (delivery.attemptCreatedAt !== undefined &&
        existing.attemptCreatedAt !== delivery.attemptCreatedAt)
    ) {
      throw new Error('room_delivery_identity_conflict')
    }
    const stored = {
      ...delivery,
      ...(existing.batchDeliveryId ? { batchDeliveryId: existing.batchDeliveryId } : {}),
      ...(existing.batchMemberIds ? { batchMemberIds: existing.batchMemberIds } : {}),
      ...(existing.previousAttemptId ? { previousAttemptId: existing.previousAttemptId } : {}),
      ...(existing.attemptCreatedAt ? { attemptCreatedAt: existing.attemptCreatedAt } : {})
    }
    db.prepare(
      `UPDATE room_deliveries SET
             status = ?, wake_id = ?, delivery_json = ?, updated_at = ?
           WHERE delivery_id = ?`
    ).run(
      delivery.status,
      delivery.wakeId ?? null,
      JSON.stringify(stored),
      delivery.updatedAt,
      delivery.id
    )
    return stored
  }
  db.prepare(
    `INSERT INTO room_deliveries(
           delivery_id, event_id, room_id, agent_id, attempt_id, status,
           wake_id, delivery_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    delivery.id,
    delivery.eventId,
    delivery.roomId,
    delivery.agentId,
    delivery.attemptId,
    delivery.status,
    delivery.wakeId ?? null,
    JSON.stringify(delivery),
    delivery.updatedAt
  )
  return delivery
}

export function insertRoomDelivery(db: RoomV2Database, delivery: RoomV2Delivery): RoomV2Delivery {
  db.exec('SAVEPOINT room_delivery_write')
  try {
    const parent = delivery.previousAttemptId
      ? readJson(
          db,
          'SELECT delivery_json AS value_json FROM room_deliveries WHERE event_id = ? AND agent_id = ? AND attempt_id = ?',
          [delivery.eventId, delivery.agentId, delivery.previousAttemptId],
          RoomV2DeliverySchema
        )
      : null
    const saved = writeRoomDelivery(db, delivery, parent?.batchMemberIds)
    settleRoomDeliveryBatch(db, saved, parent?.id)
    db.exec('RELEASE room_delivery_write')
    return saved
  } catch (error) {
    db.exec('ROLLBACK TO room_delivery_write')
    db.exec('RELEASE room_delivery_write')
    throw error
  }
}
