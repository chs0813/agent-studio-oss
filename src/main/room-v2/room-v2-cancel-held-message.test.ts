import { expect, it } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'
import { cancelHeldRoomMessage } from './room-v2-cancel-held-message'

it('withdraws a queued task notice without claiming native execution has exited', () => {
  const f = fixture()
  f.repository.putDelivery({
    ...deliveryRecord(f.event, wakeRequest(f.event), 'held', NOW, 'room_target_busy'),
    executionState: 'not_started'
  })
  expect(
    cancelHeldRoomMessage(f.repository, 'room-a', f.event.id, 'room_task_message_cancelled', NOW)
  ).toBe(true)
  expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
    status: 'cancelled',
    reason: 'room_task_message_cancelled',
    executionState: 'not_started'
  })
  expect(f.kernel.listReconciliationWakes()).toEqual([])
})
it.each(['working', 'started', 'batch'] as const)('does not withdraw %s task messages', (kind) => {
  const f = fixture()
  const row = {
    ...deliveryRecord(f.event, wakeRequest(f.event), kind === 'working' ? 'working' : 'held', NOW),
    ...(kind === 'started' ? { executionState: 'started' as const, nativeTurnId: 'turn' } : {}),
    ...(kind === 'batch' ? { batchDeliveryId: 'batch' } : {})
  }
  f.repository.putDelivery(row)
  expect(
    cancelHeldRoomMessage(f.repository, 'room-a', f.event.id, 'room_task_message_cancelled', NOW)
  ).toBe(false)
  expect(f.repository.listDeliveries(f.event.id)[0]).toEqual(row)
})
