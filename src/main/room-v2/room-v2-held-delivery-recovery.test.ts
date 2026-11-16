import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'

const MINUTE = 60_000
function nextMessage(f: ReturnType<typeof fixture>) {
  return f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'next-message',
    idempotencyKey: 'next-message',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'next task',
    correlationId: 'next',
    createdAt: NOW
  }).event
}

it('closes messages older than 24 hours and publishes the original IDs once in their own room', async () => {
  const now = new Date(Date.parse(NOW) + 25 * 60 * MINUTE)
  const f = fixture(() => now)
  const messages = [f.event, nextMessage(f)]
  for (const event of messages) {
    f.repository.putDelivery({
      ...deliveryRecord(event, wakeRequest(event), 'held', NOW, 'room_target_busy'),
      executionState: 'not_started'
    })
  }
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.repository.listHeldDeliveries()).toEqual([]))
  const notices = f.repository
    .listEvents('room-a')
    .events.filter((event) => event.body?.includes('过期未投递'))
  expect(notices).toHaveLength(1)
  expect(notices[0]?.body).toContain(f.event.id)
  expect(notices[0]?.body).toContain('next-message')
  f.service.restoreBusyHeld()
  expect(
    f.repository.listEvents('room-a').events.filter((event) => event.body?.includes('过期未投递'))
  ).toHaveLength(1)
  expect(f.adapter.send).not.toHaveBeenCalled()
})

it('only asks the release owner after 30 busy minutes and never equates exited with released', async () => {
  let time = new Date(NOW)
  const settle = vi.fn(async () => ({ released: false, executionState: 'exited' as const }))
  const f = fixture(() => time, undefined, false, settle)
  vi.mocked(f.adapter.send).mockResolvedValueOnce({ turnId: 'turn-a' })
  await f.service.deliver(f.event)
  const original = f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)
  const next = nextMessage(f)
  await f.service.deliver(next)
  time = new Date(Date.parse(NOW) + 29 * MINUTE)
  f.ticks.pulse(time.getTime())
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(settle).not.toHaveBeenCalled()
  time = new Date(Date.parse(NOW) + 30 * MINUTE)
  f.ticks.pulse(time.getTime())
  await vi.waitFor(() => expect(settle).toHaveBeenCalledWith('room-a', original!.wakeId))
  expect(f.adapter.send).toHaveBeenCalledOnce()
  expect(f.kernel.getWakeReceipt(original!.wakeId)).toEqual(original)
})

it.each(['live', 'unverifiable', 'exited'] as const)(
  'keeps a %s native turn fenced and escalates the waiting message after two hours',
  async (state) => {
    let time = new Date(NOW)
    const settle = vi.fn(async () => ({ released: false, executionState: state }))
    const f = fixture(() => time, undefined, false, settle)
    vi.mocked(f.adapter.send).mockResolvedValueOnce({ turnId: 'turn-a' })
    await f.service.deliver(f.event)
    const next = nextMessage(f)
    await f.service.deliver(next)
    time = new Date(Date.parse(NOW) + 31 * MINUTE)
    f.ticks.pulse(time.getTime())
    await vi.waitFor(() => expect(settle).toHaveBeenCalled())
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
    time = new Date(Date.parse(NOW) + 121 * MINUTE)
    f.ticks.pulse(time.getTime())
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(next.id)[0]).toMatchObject({
        status: 'failed',
        reason: 'room_target_busy_timeout'
      })
    )
    expect(
      f.repository.listAttentionItems('room-a').some((item) => item.category === 'delivery_failed')
    ).toBe(true)
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  }
)

it.each(['room_native_wake_not_executed', 'room_agent_reply_delivery_held'])(
  'expires %s after one hour when the target remains unavailable',
  async (reason) => {
    const f = fixture(() => new Date(Date.parse(NOW) + 61 * MINUTE))
    f.resolveContext.mockImplementation(() => {
      throw new Error('room_native_owner_unavailable')
    })
    f.repository.putDelivery({
      ...deliveryRecord(f.event, wakeRequest(f.event), 'held', NOW, reason),
      executionState: 'not_started'
    })
    f.service.restoreBusyHeld()
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
        status: 'failed',
        reason: 'room_held_delivery_timeout'
      })
    )
    expect(f.adapter.send).not.toHaveBeenCalled()
  }
)

it('rolls back expiry when persisting its durable evidence fails', () => {
  const now = new Date(Date.parse(NOW) + 25 * 60 * MINUTE)
  const f = fixture(() => now)
  const delivery = f.repository.putDelivery({
    ...deliveryRecord(f.event, wakeRequest(f.event), 'held', NOW, 'room_target_busy'),
    executionState: 'not_started'
  })
  const append = vi.spyOn(f.repository.runtimeEvents, 'append').mockImplementationOnce(() => {
    throw new Error('injected_persistence_failure')
  })
  expect(() => f.repository.expireHeldDeliveries(now, () => false)).toThrow(
    'injected_persistence_failure'
  )
  expect(f.repository.getDeliveryById(delivery.id)?.status).toBe('held')
  expect(
    f.repository.listEvents('room-a').events.some((event) => event.body?.includes('过期未投递'))
  ).toBe(false)
  append.mockRestore()
})

it('keeps an already-cancelled native execution busy until the original owner proves it exited', async () => {
  let time = new Date(NOW)
  let state: 'live' | 'exited' = 'live'
  const settle = vi.fn(async () => ({ released: state === 'exited', executionState: state }))
  const f = fixture(() => time, undefined, false, settle)
  vi.mocked(f.adapter.send).mockResolvedValueOnce({ turnId: 'turn-a' })
  await f.service.deliver(f.event)
  const original = f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)!
  f.kernel.recordWakeReceipt({ ...original, state: 'cancelled' })
  const event = nextMessage(f)
  f.repository.putDelivery({
    ...deliveryRecord(event, wakeRequest(event), 'held', NOW, 'room_target_busy'),
    executionState: 'not_started'
  })
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(settle).toHaveBeenCalled())
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
  state = 'exited'
  time = new Date(Date.parse(NOW) + MINUTE)
  vi.mocked(f.adapter.send).mockImplementationOnce(async () => {
    f.emit(f.frame('working', '', 'turn-b'))
    f.emit(f.frame('completed', 'done', 'turn-b'))
    return { turnId: 'turn-b' }
  })
  f.ticks.pulse(time.getTime())
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledTimes(2))
  expect(f.listeners.size).toBe(0)
  expect(f.kernel.getWakeReceipt(original.wakeId)).toEqual({ ...original, state: 'cancelled' })
})

it('closes while an owner inspection is pending without resending or touching a closed repository', async () => {
  let time = new Date(NOW)
  const settle = vi.fn(() => new Promise<{ released: boolean; executionState: 'exited' }>(() => {}))
  const f = fixture(() => time, undefined, false, settle)
  vi.mocked(f.adapter.send).mockResolvedValueOnce({ turnId: 'turn-a' })
  await f.service.deliver(f.event)
  await f.service.deliver(nextMessage(f))
  time = new Date(Date.parse(NOW) + 31 * MINUTE)
  f.ticks.pulse(time.getTime())
  await vi.waitFor(() => expect(settle).toHaveBeenCalled())
  await f.service.close()
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
})
