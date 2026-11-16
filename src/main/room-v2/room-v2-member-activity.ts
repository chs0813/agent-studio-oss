import type { StudioReportedModel } from '../../shared/studio-usage'
import type { RoomV2MemberActivity } from '../../shared/room-v2-api-types'
import {
  RoomV2DeliverySchema,
  type RoomV2Delivery,
  type RoomV2AttentionItem
} from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import { readJsonList } from './room-v2-record-utils'
import { roomDeliveryReason } from './room-v2-delivery-reason'
import { undeliveredAttentionId } from './room-v2-native-delivery-records'

const WORKING: ReadonlySet<RoomV2Delivery['status']> = new Set([
  'pending',
  'accepted',
  'wake_requested',
  'working'
])
const ATTENTION: ReadonlySet<RoomV2Delivery['status']> = new Set(['failed', 'held', 'unknown'])

/** Each member's state from its latest delivery in the room; members never woken here are absent. */
export function listRoomMemberActivity(
  repository: {
    listLatestMemberDeliveries(roomId: string): RoomV2Delivery[]
    getEventById(roomId: string, eventId: string): Readonly<{ createdAt: string }> | null
  },
  roomId: string,
  attentionItems: readonly RoomV2AttentionItem[] = [],
  readReportedModel?: (roomId: string, agentId: string) => StudioReportedModel | null
): RoomV2MemberActivity[] {
  return repository.listLatestMemberDeliveries(roomId).flatMap((delivery) => {
    if (delivery.status === 'cancelled') {
      return []
    }
    const related = attentionItems.filter(
      (item) =>
        item.roomId === roomId &&
        ((item.source.kind === 'delivery' && item.source.id === delivery.id) ||
          (item.source.kind === 'wake' && item.source.id === delivery.wakeId) ||
          (item.source.kind === 'event' &&
            item.source.id === delivery.eventId &&
            delivery.wakeId &&
            item.id === undeliveredAttentionId(delivery.wakeId)))
    )
    const open = related.find((item) => item.status === 'open')
    // Why: a failure someone has already dealt with is history, not a request. Reading the latest
    // delivery alone left "needs attention" on the member with nothing to act on. A failure that
    // never raised an item stays an attention state: no one has seen it.
    const settledFailure =
      delivery.status === 'failed' && !open && related.some((item) => item.status !== 'open')
    const state = WORKING.has(delivery.status)
      ? 'working'
      : ATTENTION.has(delivery.status) && !settledFailure
        ? 'attention'
        : 'done'
    const since =
      state === 'working'
        ? (repository.getEventById(roomId, delivery.eventId)?.createdAt ?? delivery.updatedAt)
        : delivery.updatedAt
    const attention = state === 'attention' ? open : undefined
    const reported = readReportedModel?.(roomId, delivery.agentId)
    return [
      {
        ...(reported ? { model: reported.model, modelReportedAt: reported.reportedAt } : {}),
        agentId: delivery.agentId,
        ...(delivery.status === 'held' || delivery.status === 'unknown'
          ? { deliveryStatus: delivery.status }
          : {}),
        state,
        since,
        ...roomDeliveryReason(delivery),
        ...(delivery.quotaResetAt ? { quotaResetAt: delivery.quotaResetAt } : {}),
        ...(attention ? { attentionId: attention.id } : {}),
        ...(settledFailure ? { settledFailure: true as const, eventId: delivery.eventId } : {})
      }
    ]
  })
}

/** Each member's most recently updated delivery in the room. */
export function readLatestMemberDeliveries(
  db: RoomV2Database,
  roomId: string,
  status?: RoomV2Delivery['status']
): RoomV2Delivery[] {
  return readJsonList(
    db,
    `WITH current_attempts AS (
       SELECT d.*, d.rowid AS ordinal FROM room_deliveries AS d
       WHERE d.room_id = ? AND (? = '' OR d.status = ?) AND NOT EXISTS (
         SELECT 1 FROM room_deliveries AS successor
         WHERE successor.room_id = d.room_id AND successor.event_id = d.event_id
           AND successor.agent_id = d.agent_id
           AND json_extract(successor.delivery_json, '$.previousAttemptId') = d.attempt_id
       )
     ), ranked AS (
       SELECT delivery_json, agent_id, ROW_NUMBER() OVER (
         PARTITION BY agent_id ORDER BY updated_at DESC, ordinal DESC
       ) AS rank FROM current_attempts
     ) SELECT delivery_json AS value_json FROM ranked WHERE rank = 1 ORDER BY agent_id`,
    [roomId, status ?? '', status ?? ''],
    RoomV2DeliverySchema
  )
}

export function hasUnsettledRoomDelivery(db: RoomV2Database, roomId: string): boolean {
  return !!db
    .prepare(`SELECT 1 FROM room_deliveries AS d WHERE d.room_id = ?
    AND d.status NOT IN ('completed', 'failed', 'cancelled')
    AND NOT EXISTS (SELECT 1 FROM room_deliveries AS successor
      WHERE successor.room_id = d.room_id AND successor.event_id = d.event_id
        AND successor.agent_id = d.agent_id
        AND json_extract(successor.delivery_json, '$.previousAttemptId') = d.attempt_id)
    LIMIT 1`)
    .get(roomId)
}
