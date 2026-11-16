import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { shouldCoalesceRoomWake } from './room-v2-wake-coalesce'
import { wakeRequest } from './room-v2-native-delivery-records'

const owner = { kind: 'operator' as const, id: 'owner' }

function pilot(f: ReturnType<typeof fixture>) {
  f.repository.contextPolicy.configure('room-a', owner, {
    confidentiality: 'non_confidential',
    itemSessions: true,
    updatedAt: NOW
  })
}

it('merges automatic posts in a pilot Room, then sends them as one wake', async () => {
  let time = new Date(NOW)
  const f = fixture(() => time)
  pilot(f)
  await f.service.deliver(f.event)
  expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
    status: 'held',
    reason: 'room_wake_coalesce'
  })
  f.service.restoreBusyHeld()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(f.adapter.send).not.toHaveBeenCalled()
  time = new Date(Date.parse(NOW) + 46_000)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})

it('leaves Rooms outside the pilot, the user, @-requests and approvals immediate', () => {
  const f = fixture(() => new Date(NOW))
  const automatic = wakeRequest(f.event)
  expect(shouldCoalesceRoomWake(f.repository, f.event, automatic)).toBe(false)
  pilot(f)
  expect(shouldCoalesceRoomWake(f.repository, f.event, automatic)).toBe(true)
  expect(
    shouldCoalesceRoomWake(f.repository, f.event, { ...automatic, initiator: 'operator' })
  ).toBe(false)
  expect(
    shouldCoalesceRoomWake(f.repository, { ...f.event, id: 'room-approval-request-x' }, automatic)
  ).toBe(false)
})
