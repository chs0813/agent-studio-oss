import { expect, it } from 'vitest'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { roomDeliveryFailurePlan } from './room-v2-delivery-failure-policy'

const at = '2026-11-07T00:00:00.000Z'
const failure = (
  id: string,
  reason = 'room_native_open_failed',
  previousAttemptId?: string
): RoomV2Delivery => ({
  schemaVersion: 2,
  id,
  attemptId: id,
  wakeId: id,
  roomId: 'room',
  eventId: 'event',
  agentId: 'agent',
  status: 'failed',
  executionState: 'not_started',
  reason,
  previousAttemptId,
  updatedAt: at
})

it('waits 1 / 5 / 15 minutes and exhausts three automatic attempts on the same lineage', () => {
  const chain = [
    failure('a'),
    failure('b', undefined, 'a'),
    failure('c', undefined, 'b'),
    failure('d', undefined, 'c')
  ]
  expect(chain.slice(0, 3).map((item) => roomDeliveryFailurePlan(item, chain))).toEqual([
    { kind: 'retry', attempt: 1, dueAt: '2026-11-07T00:01:00.000Z' },
    { kind: 'retry', attempt: 2, dueAt: '2026-11-07T00:05:00.000Z' },
    { kind: 'retry', attempt: 3, dueAt: '2026-11-07T00:15:00.000Z' }
  ])
  expect(roomDeliveryFailurePlan(chain[3]!, chain)).toEqual({ kind: 'permanent' })
})

it.each([
  'authentication_failed',
  'room_creation_context_conflict',
  'version_unsupported',
  'grok_model_switch_unsupported',
  'room_target_busy_timeout',
  'unverifiable'
])('sends permanent %s failures to operations without another attempt', (reason) => {
  const item = failure('a', reason)
  expect(roomDeliveryFailurePlan(item, [item])).toEqual({ kind: 'permanent' })
})

it.each(['room_native_owner_unavailable', 'room_native_wake_not_executed', 'open_failed'])(
  'retries a positively unstarted %s failure',
  (reason) => {
    const item = failure('a', reason)
    expect(roomDeliveryFailurePlan(item, [item]).kind).toBe('retry')
  }
)

it.each(['started', undefined] as const)(
  'does not infer not-started from absent turn ids (%s)',
  (executionState) => {
    const item = { ...failure('a'), executionState }
    expect(roomDeliveryFailurePlan(item, [item])).toEqual({ kind: 'permanent' })
  }
)

it.each(['room_operator_abandoned', 'cancelled', 'quota_exhausted'])(
  'leaves %s with its original cancellation or quota owner',
  (reason) => {
    const item = failure('a', reason)
    expect(roomDeliveryFailurePlan(item, [item])).toEqual({ kind: 'ignore' })
  }
)
