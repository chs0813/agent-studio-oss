import { expect, it } from 'vitest'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { currentRoomEventDeliveries } from './room-v2-current-deliveries'

it('selects the successor even when an old attempt has a later update, independently per recipient', () => {
  const original: RoomV2Delivery = {
    schemaVersion: 2,
    id: 'd1',
    roomId: 'room',
    eventId: 'event',
    agentId: 'a',
    attemptId: 'old',
    status: 'held',
    reason: 'quota_exhausted',
    updatedAt: '2026-10-30T10:00:02Z'
  }
  const successor: RoomV2Delivery = {
    ...original,
    id: 'd2',
    attemptId: 'new',
    previousAttemptId: 'old',
    status: 'working',
    updatedAt: '2026-10-30T10:00:01Z'
  }
  const other: RoomV2Delivery = { ...original, id: 'd3', agentId: 'b', attemptId: 'other' }
  expect(currentRoomEventDeliveries([successor, original, other])).toEqual([successor, other])
})
