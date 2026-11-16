import { describe, expect, it } from 'vitest'
import { roomDeliveryReason } from './room-v2-delivery-reason'

describe('roomDeliveryReason', () => {
  it.each([
    ['held', undefined, 'delivery_held'],
    ['unknown', undefined, 'outcome_unknown'],
    ['unknown', 'room_native_reply_persist_failed', 'persist_failed'],
    ['held', 'folder_busy', 'folder_busy'],
    ['held', 'grant_required', 'grant_required'],
    ['held', 'approval_pending', 'approval_pending'],
    ['failed', 'room_native_tool_reconnect_required', 'permission_reconnect'],
    ['held', 'quota_exhausted', 'quota_exhausted'],
    ['failed', 'provider_not_ready', 'delivery_failed'],
    ['failed', 'constructor', 'delivery_failed']
  ] as const)('classifies %s / %s from its own evidence', (status, reason, expected) => {
    expect(roomDeliveryReason({ status, reason })).toEqual({
      reasonCode: expected,
      ...(reason ? { reasonDetail: reason } : {})
    })
  })

  it('does not infer quota exhaustion from another delivery or a generic hold', () => {
    roomDeliveryReason({ status: 'held', reason: 'quota_exhausted' })
    expect(
      roomDeliveryReason({ status: 'held', reason: 'room_agent_reply_delivery_held' })
    ).toEqual({ reasonCode: 'delivery_held', reasonDetail: 'room_agent_reply_delivery_held' })
    expect(
      roomDeliveryReason({ status: 'unknown', reason: 'room_native_reply_persist_failed' })
    ).toEqual({ reasonCode: 'persist_failed', reasonDetail: 'room_native_reply_persist_failed' })
  })

  it('does not carry an obsolete failure into an active or completed delivery', () => {
    expect(roomDeliveryReason({ status: 'working', reason: 'quota_exhausted' })).toEqual({})
    expect(roomDeliveryReason({ status: 'completed', reason: 'folder_busy' })).toEqual({})
  })
})
