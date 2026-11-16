import { expect, it } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'
import { matchesRoomDeliveryAttempt, quotaRetryRequest } from './room-v2-delivery-attempt'

it('keeps the message identity and creates one linked attempt with a fresh deadline', () => {
  const f = fixture()
  const original = wakeRequest(f.event)
  const held = {
    ...deliveryRecord(f.event, original, 'held', NOW, 'quota_exhausted'),
    executionState: 'not_started' as const
  }
  const now = '2026-10-30T16:31:00.000Z'
  const retry = quotaRetryRequest(f.event, [held], held.attemptId, now)
  expect(retry.wakeId).not.toBe(original.wakeId)
  expect(retry.correlation.causationId).toBe(f.event.id)
  expect(retry.createdAt).toBe(now)
  expect(Date.parse(retry.expiresAt)).toBeGreaterThan(Date.parse(now))
  const pending = {
    ...deliveryRecord(f.event, retry, 'pending', now),
    previousAttemptId: held.attemptId,
    attemptCreatedAt: now
  }
  expect(
    quotaRetryRequest(f.event, [held, pending], held.attemptId, '2026-11-01T00:00:00.000Z')
  ).toEqual(retry)
  expect(matchesRoomDeliveryAttempt(f.event, retry, [held, pending])).toBe(true)
  expect(
    matchesRoomDeliveryAttempt(f.event, { ...retry, expiresAt: original.expiresAt }, [
      held,
      pending
    ])
  ).toBe(false)
  f.repository.putDelivery(held)
  f.repository.putDelivery(pending)
  const updated = f.repository.putDelivery(deliveryRecord(f.event, retry, 'working', now))
  expect(updated.previousAttemptId).toBe(held.attemptId)
  expect(updated.attemptCreatedAt).toBe(now)
})

it.each([undefined, 'started'] as const)(
  'refuses a quota retry without proof that execution never started: %s',
  (executionState) => {
    const f = fixture()
    const held = {
      ...deliveryRecord(f.event, wakeRequest(f.event), 'held', NOW, 'quota_exhausted'),
      executionState
    }
    expect(() => quotaRetryRequest(f.event, [held], held.attemptId, NOW)).toThrow(
      'room_quota_retry_execution_unconfirmed'
    )
  }
)
