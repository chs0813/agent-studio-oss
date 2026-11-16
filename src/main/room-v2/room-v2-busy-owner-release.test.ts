import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { expect, it, vi } from 'vitest'
import { roomMemberBusy } from './room-v2-busy-delivery-owner'
import { RoomV2NativeCallLifetime } from './room-v2-native-call-lifetime'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { wakeRequest } from './room-v2-native-delivery-records'
import type { NativeSessionExecutionState } from '../../shared/native-session-adapter-types'
import type { RoomNativeDeliveryDependencies } from './room-v2-native-delivery-types'

async function check(
  settleExitedBusyWake: RoomNativeDeliveryDependencies['settleExitedBusyWake'],
  cancelled = false
) {
  const f = fixture()
  const original = wakeRequest({ ...f.event, id: 'original-busy' })
  f.kernel.requestWake(original)
  f.kernel.recordWakeReceipt({
    ...f.kernel.getWakeReceipt(original.wakeId)!,
    state: cancelled ? 'cancelled' : 'unknown',
    ...(cancelled ? { reason: 'room_busy_execution_exited' } : {}),
    executionRef: {
      transport: 'native_session',
      runtimeId: 'runtime-a',
      sessionId: 'stored-a',
      turnId: 'turn-a'
    }
  })
  const receipt = f.kernel.getWakeReceipt(original.wakeId)
  const record = vi.spyOn(f.kernel, 'recordWakeReceipt')
  const onExited = vi.fn()
  f.adapter.inspectExecutionState = vi.fn(async () => 'exited' as const)
  const calls = new RoomV2NativeCallLifetime()
  try {
    const busy = await roomMemberBusy(
      {
        repository: f.repository,
        kernel: f.kernel,
        conversations: f.conversations,
        coordinator: f.coordinator,
        settleExitedBusyWake
      },
      wakeRequest(f.event),
      new Date(Date.parse(NOW) + 31 * 60_000),
      calls,
      onExited
    )
    expect(record).not.toHaveBeenCalled()
    expect(f.kernel.getWakeReceipt(original.wakeId)).toEqual(receipt)
    expect(f.adapter.inspectExecutionState).not.toHaveBeenCalled()
    return { busy, onExited, original }
  } finally {
    await calls.close()
  }
}

it.each([
  { executionState: 'live', released: false },
  { executionState: 'unverifiable', released: false },
  { executionState: 'exited', released: false },
  { executionState: 'exited', released: true }
] satisfies { executionState: NativeSessionExecutionState; released: boolean }[])(
  'consumes only the owner release decision (%j) without settling the unknown receipt',
  async (result) => {
    const settle = vi.fn(async () => result)
    const checked = await check(settle)
    expect(checked.busy).toBe(!result.released)
    expect(settle).toHaveBeenCalledWith('room-a', checked.original.wakeId)
    expect(checked.onExited).toHaveBeenCalledTimes(result.released ? 1 : 0)
  }
)

it('continues waiting when the release owner throws', async () => {
  const result = await check(async () => {
    throw new Error('owner unavailable')
  })
  expect(result.busy).toBe(true)
  expect(result.onExited).not.toHaveBeenCalled()
})

it('rejects a missing settlement dependency before opening native delivery', () => {
  const f = fixture()
  const deps = {
    repository: f.repository,
    kernel: f.kernel,
    conversations: f.conversations,
    coordinator: f.coordinator,
    settleExitedBusyWake: f.recovery.settleExitedBusyWake
  }
  Reflect.deleteProperty(deps, 'settleExitedBusyWake')
  expect(() => new RoomV2NativeDelivery(deps)).toThrow('room_busy_settlement_unavailable')
})

it('trusts legacy cancelled exit attestations without rechecking an unavailable owner', async () => {
  const result = await check(
    async () => ({ released: false, executionState: 'unverifiable' }),
    true
  )
  expect(result.busy).toBe(false)
  expect(result.onExited).not.toHaveBeenCalled()
})

it('the settlement owner durably attests a cancelled execution only after native exit', async () => {
  const f = fixture()
  await f.conversations.open('room-a', 'agent-a')
  const original = wakeRequest(f.event)
  f.kernel.requestWake(original)
  f.kernel.recordWakeReceipt({
    ...f.kernel.getWakeReceipt(original.wakeId)!,
    state: 'cancelled',
    reason: 'user_cancel',
    executionRef: {
      transport: 'native_session',
      runtimeId: 'runtime-a',
      sessionId: 'stored-a',
      turnId: 'turn-a'
    }
  })
  f.adapter.inspectExecutionState = vi.fn(async () => 'exited' as const)
  expect(await f.recovery.settleExitedBusyWake('room-a', original.wakeId)).toMatchObject({
    released: true,
    executionState: 'exited'
  })
  expect(f.kernel.getWakeReceipt(original.wakeId)).toMatchObject({
    state: 'cancelled',
    reason: 'room_busy_execution_exited'
  })
})
