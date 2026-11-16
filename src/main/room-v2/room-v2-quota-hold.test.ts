import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'

it('pauses before sending, then uses a linked new attempt for the same original message', async () => {
  let paused = true
  let time = NOW
  const identity = nativeQuotaIdentity('claude', 'test-account')!
  const f = fixture(
    () => new Date(time),
    (candidate) =>
      paused && candidate.credentialRef === identity.credentialRef
        ? { identity, observedAt: NOW, resetAt: '2026-10-30T16:30:00.000Z' }
        : null
  )
  f.adapter.getQuotaIdentity = vi.fn(async () => identity)
  const initial = await f.service.deliver(f.event)
  expect(f.adapter.send).not.toHaveBeenCalled()
  expect(f.repository.listDeliveries(f.event.id)).toEqual([
    expect.objectContaining({
      status: 'held',
      executionState: 'not_started',
      reason: 'quota_exhausted'
    })
  ])
  expect(f.repository.listAttentionItems('room-a')).toEqual([
    expect.objectContaining({ category: 'held', status: 'open' })
  ])
  paused = false
  time = '2026-10-30T16:31:00.000Z'
  const resumed = await f.service.retryQuotaHeld(f.event, initial.wakeId, 'agent-a')
  expect(resumed.wakeId).not.toBe(initial.wakeId)
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
  expect(
    f.repository.listAttentionItems('room-a').filter((item) => item.status === 'open')
  ).toEqual([])
  const deliveries = f.repository.listDeliveries(f.event.id)
  expect(deliveries).toHaveLength(2)
  expect(deliveries.find((item) => item.wakeId === resumed.wakeId)).toMatchObject({
    status: 'completed',
    previousAttemptId: initial.wakeId
  })
  expect(
    f.repository.listEvents('room-a').events.filter((event) => event.actor.kind === 'operator')
  ).toHaveLength(1)
  expect(await f.service.retryQuotaHeld(f.event, initial.wakeId, 'agent-a')).toEqual(resumed)
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
})
