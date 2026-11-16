import { describe, expect, it } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, stable, wakeRequest } from './room-v2-native-delivery-records'
import { repairRoomDeliveryAttention } from './room-v2-delivery-attention'
import {
  listUndeliveredRoomMessages,
  resolveUndeliveredRoomMessage
} from './room-v2-undelivered-messages'
import { listRoomMemberActivity } from './room-v2-member-activity'
import { RoomV2ProductService } from './room-v2-product-service'

describe('missing Room delivery attention', () => {
  it('repairs a pre-dispatch hold once, preserving the original delivery and reason', () => {
    const f = fixture()
    const request = wakeRequest(f.event)
    const delivery = f.repository.putDelivery(
      deliveryRecord(f.event, request, 'held', NOW, 'room_mention_delivery_held')
    )
    const product = new RoomV2ProductService(f.repository, {
      listAgents: () => [],
      repairDeliveryAttention: (roomId) =>
        repairRoomDeliveryAttention(f.repository, f.kernel, roomId)
    })
    product.getRoom('room-a')
    product.getRoom('room-a')
    const items = f.repository.listAttentionItems('room-a')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ category: 'delivery_failed', status: 'open' })
    expect(listUndeliveredRoomMessages(f.repository, 'room-a')).toMatchObject([
      { eventId: f.event.id, agentId: 'agent-a', reason: 'room_mention_delivery_held' }
    ])
    expect(listRoomMemberActivity(f.repository, 'room-a', items)[0]?.attentionId).toBe(items[0]?.id)
    expect(f.repository.listDeliveries(f.event.id)).toEqual([delivery])
    expect(f.adapter.send).not.toHaveBeenCalled()
    resolveUndeliveredRoomMessage(f.repository, 'room-a', items[0]!.id, 'cancelled', NOW)
    expect(product.getRoom('room-a').memberActivity).toEqual([])
    expect(f.repository.listAttentionItems('room-a')).toMatchObject([{ status: 'resolved' }])
  })

  it('attaches an unknown wake to exact recovery, never to a resend action', () => {
    const f = fixture()
    const request = wakeRequest(f.event)
    const result = f.kernel.requestWake(request)
    f.kernel.recordWakeReceipt({ ...result.receipt, state: 'unknown', updatedAt: NOW })
    const delivery = f.repository.putDelivery(
      deliveryRecord(f.event, request, 'unknown', NOW, 'room_native_reply_persist_failed')
    )
    repairRoomDeliveryAttention(f.repository, f.kernel, 'room-a')
    repairRoomDeliveryAttention(f.repository, f.kernel, 'room-a')
    expect(f.repository.listAttentionItems('room-a')).toMatchObject([
      {
        id: stable('room-recovery', request.wakeId),
        category: 'human_required',
        source: { id: delivery.id }
      }
    ])
    expect(listUndeliveredRoomMessages(f.repository, 'room-a')).toEqual([])
  })

  it('does not offer resend for a live wake or invent not-started evidence for unknown history', () => {
    const f = fixture()
    const request = wakeRequest(f.event)
    f.kernel.requestWake(request)
    f.repository.putDelivery(
      deliveryRecord(f.event, request, 'held', NOW, 'room_mention_delivery_held')
    )
    repairRoomDeliveryAttention(f.repository, f.kernel, 'room-a')
    expect(listUndeliveredRoomMessages(f.repository, 'room-a')).toEqual([])
    f.repository.putDelivery(
      deliveryRecord(f.event, request, 'unknown', NOW, 'unknown_legacy_reason')
    )
    repairRoomDeliveryAttention(f.repository, f.kernel, 'room-a')
    expect(listUndeliveredRoomMessages(f.repository, 'room-a')).toEqual([])
  })
})

it.each(['not_started', 'started'] as const)(
  'repairs a missing quota attention item for %s work without sending',
  (executionState) => {
    const f = fixture()
    const request = wakeRequest(f.event)
    const result = f.kernel.requestWake(request)
    f.kernel.recordWakeReceipt({
      ...result.receipt,
      state: 'held',
      reason: 'quota_exhausted',
      updatedAt: NOW
    })
    f.repository.putDelivery({
      ...deliveryRecord(f.event, request, 'held', NOW, 'quota_exhausted'),
      executionState
    })
    repairRoomDeliveryAttention(f.repository, f.kernel, 'room-a')
    expect(f.repository.listAttentionItems('room-a')).toMatchObject([
      { category: 'held', status: 'open' }
    ])
    expect(f.adapter.send).not.toHaveBeenCalled()
  }
)
