import type { RoomV2Delivery, RoomV2EventDraft } from '../../shared/room-v2-types'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import type { RoomV2EventStore } from './room-v2-event-store'
import { stable } from './room-v2-native-delivery-records'

const HELD_MAX_AGE_MS = 24 * 60 * 60_000

/** Closing the originals and publishing their group notice share the existing Room transaction. */
export function expireHeldRoomDeliveries(
  db: RoomV2Database,
  domain: RoomV2DomainStore,
  events: RoomV2EventStore,
  now: Date,
  issued: (wakeId: string) => boolean
): void {
  db.exec('SAVEPOINT room_held_expiry')
  let results: ReturnType<RoomV2EventStore['appendWithoutTransaction']>
  try {
    const rooms = new Map<string, RoomV2Delivery[]>()
    for (const delivery of domain.listHeldDeliveries(true)) {
      const event = events.getById(delivery.roomId, delivery.eventId)
      if (
        !event ||
        now.getTime() - Date.parse(event.createdAt) < HELD_MAX_AGE_MS ||
        (delivery.status === 'pending' && issued(delivery.wakeId!))
      ) {
        continue
      }
      domain.putDelivery({
        ...delivery,
        status: 'cancelled',
        reason: 'room_held_delivery_expired',
        updatedAt: now.toISOString()
      })
      const originals = delivery.batchMemberIds
        ?.map((id) => domain.getDeliveryById(id)!)
        .filter(Boolean) ?? [delivery]
      const expired = rooms.get(delivery.roomId) ?? []
      expired.push(...originals)
      rooms.set(delivery.roomId, expired)
      const ids = new Set([delivery.id, ...originals.map((item) => item.id)])
      for (const attention of domain.listAttentionItems(delivery.roomId)) {
        if (
          attention.status === 'open' &&
          attention.source.kind === 'delivery' &&
          ids.has(attention.source.id)
        ) {
          domain.putAttentionItem({
            ...attention,
            status: 'resolved',
            updatedAt: now.toISOString()
          })
        }
      }
    }
    const notices: RoomV2EventDraft[] = [...rooms].map(([roomId, expired]) => {
      const id = stable(
        'room-held-expired',
        expired
          .map((item) => item.id)
          .sort()
          .join('\n')
      )
      return {
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        correlationId: id,
        roomId,
        type: 'message',
        actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
        body: `以下挂起消息已超过 24 小时，已关闭为“过期未投递”。请本群负责人决定是否重新发送。\n${expired.map((item) => `- ${item.eventId} → ${item.agentId}（${item.reason}）`).join('\n')}`,
        createdAt: now.toISOString()
      }
    })
    results = events.appendWithoutTransaction(notices)
    db.exec('RELEASE room_held_expiry')
  } catch (error) {
    db.exec('ROLLBACK TO room_held_expiry')
    db.exec('RELEASE room_held_expiry')
    throw error
  }
  events.publishCommitted(results)
}
