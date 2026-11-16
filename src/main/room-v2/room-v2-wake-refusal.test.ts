import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { wakeRequest } from './room-v2-native-delivery-records'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'

function finish(f: ReturnType<typeof fixture>, wakeId: string): void {
  const receipt = f.kernel.getWakeReceipt(wakeId)!
  f.kernel.recordWakeReceipt({ ...receipt, state: 'completed', updatedAt: NOW })
}

it('holds a quota retry that meets a busy member and sends it once the member is idle', async () => {
  let paused = true
  const identity = nativeQuotaIdentity('hermes', 'account')!
  const f = fixture(
    () => new Date(NOW),
    () => (paused ? { identity, observedAt: NOW } : null)
  )
  f.adapter.getQuotaIdentity = vi.fn(async () => identity)
  const held = await f.service.deliver(f.event)
  paused = false
  const competing = f.kernel.requestWake(wakeRequest({ ...f.event, id: 'competing-event' }))
  const refused = await f.service.retryQuotaHeld(f.event, held.wakeId, 'agent-a')
  expect(refused.state).toBe('rejected')
  expect(f.adapter.send).not.toHaveBeenCalled()
  expect(
    f.repository.listDeliveries(f.event.id).find((item) => item.wakeId === refused.wakeId)
  ).toMatchObject({
    status: 'held',
    reason: 'room_target_busy',
    executionState: 'not_started',
    previousAttemptId: held.wakeId
  })
  finish(f, competing.request.wakeId)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})

it('waits for a busy member instead of failing a first delivery, and never asks the operator', async () => {
  const f = fixture()
  const competing = f.kernel.requestWake(wakeRequest({ ...f.event, id: 'competing-event' }))
  expect((await f.service.deliver(f.event)).state).toBe('rejected')
  expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
    status: 'held',
    reason: 'room_target_busy'
  })
  expect(f.repository.listAttentionItems('room-a')).toEqual([])
  expect(f.adapter.send).not.toHaveBeenCalled()
  // Still busy: nothing is sent.
  f.service.restoreBusyHeld()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(f.adapter.send).not.toHaveBeenCalled()
  finish(f, competing.request.wakeId)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})

it('holds a message for a member still being set up and sends it once the member is ready', async () => {
  const f = fixture()
  const ready = f.resolveContext.getMockImplementation()!
  f.resolveContext.mockImplementation(() => {
    throw new Error('room_native_owner_unavailable')
  })
  const receipt = await f.service.deliver(f.event)
  expect(receipt).toMatchObject({ state: 'requested', reason: 'room_member_not_ready' })
  expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
    status: 'held',
    reason: 'room_member_not_ready',
    executionState: 'not_started'
  })
  expect(f.repository.listAttentionItems('room-a')).toEqual([])
  f.resolveContext.mockImplementation(ready)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})
