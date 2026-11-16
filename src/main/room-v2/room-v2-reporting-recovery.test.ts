import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'

async function recoveryFixture(state: 'live' | 'unverifiable') {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  const f = fixture()
  Object.assign(f.adapter, { inspectExecutionState: vi.fn(async () => state) })
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'known-turn' })
  const conversations = new RoomV2NativeConversations(f.repository, {
    adapters: new Map([['hermes', f.adapter]]),
    resolveContext: f.resolveContext
  })
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
  await f.service.deliver(f.event)
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  const attention = f.repository
    .listAttentionItems('room-a')
    .find((item) => item.category === 'human_required')!
  expect(attention).toBeDefined()
  return { ...f, recovery, attention, conversations }
}
it('releases an unverifiable fence only on the authenticated responsible lead decision and records its uncertainty', async () => {
  const f = await recoveryFixture('unverifiable')
  const assertCurrent = vi.fn()
  await f.recovery.abandon('room-a', f.attention.id, {
    actor: { kind: 'agent', id: 'lead' },
    note: '放弃未能确认的原回合',
    assertCurrent
  })
  expect(assertCurrent).toHaveBeenCalled()
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('resolved')
  expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
    recoveryResolution: {
      decision: 'abandon',
      executionState: 'unverifiable',
      released: true,
      actor: { kind: 'agent', id: 'lead' },
      decidedAt: NOW
    }
  })
  expect(f.adapter.send).toHaveBeenCalledOnce()
  const { sequence: _sequence, ...draft } = f.event
  const next = f.repository.appendEvent({
    ...draft,
    id: 'after-abandon',
    idempotencyKey: 'after-abandon',
    correlationId: 'after-abandon',
    body: '下一件独立任务'
  }).event
  await f.service.deliver(next)
  expect(f.adapter.send).toHaveBeenCalledTimes(2)
})
it('keeps a live fence even when the responsible lead abandons it', async () => {
  const f = await recoveryFixture('live')
  await f.recovery.abandon('room-a', f.attention.id, {
    actor: { kind: 'agent', id: 'lead' },
    assertCurrent: () => {}
  })
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
  expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('open')
  expect(f.adapter.send).toHaveBeenCalledOnce()
})
it('releases a live fence that becomes unverifiable after the abort on the lead decision', async () => {
  const f = await recoveryFixture('live')
  vi.mocked(f.adapter.inspectExecutionState!)
    .mockResolvedValueOnce('live')
    .mockResolvedValueOnce('unverifiable')
  await f.recovery.abandon('room-a', f.attention.id, {
    actor: { kind: 'agent', id: 'lead' },
    assertCurrent: () => {}
  })
  expect(f.adapter.abort).toHaveBeenCalled()
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('resolved')
  expect(f.repository.listDeliveries(f.event.id)[0]?.recoveryResolution).toMatchObject({
    executionState: 'unverifiable',
    released: true
  })
})
it('does not release an unverifiable fence when no explicit decision was supplied', async () => {
  const f = await recoveryFixture('unverifiable')
  await f.recovery.abandon('room-a', f.attention.id)
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
})

it('rechecks authority after the native probe and leaves the fence when the lead was replaced', async () => {
  const f = await recoveryFixture('unverifiable')
  let checks = 0
  const decision = {
    actor: { kind: 'agent' as const, id: 'old-lead' },
    assertCurrent: () => {
      if (++checks > 1) {
        throw new Error('studio_recovery_decider_changed')
      }
    }
  }
  await expect(f.recovery.abandon('room-a', f.attention.id, decision)).rejects.toThrow(
    'studio_recovery_decider_changed'
  )
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
  expect(f.adapter.abort).not.toHaveBeenCalled()
})
it('allows the responsible lead to release an orphaned fence after the one-hour recovery has closed', async () => {
  const f = await recoveryFixture('unverifiable')
  vi.setSystemTime(new Date(Date.parse(NOW) + 61 * 60_000))
  await f.recovery.recover('room-a', f.attention.id)
  expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('resolved')
  expect(f.recovery.reference('room-a', f.attention.id)).toMatchObject({ agentId: 'agent-a' })
  await f.recovery.abandon('room-a', f.attention.id, {
    actor: { kind: 'agent', id: 'lead' },
    assertCurrent: () => {}
  })
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  expect(f.repository.listDeliveries(f.event.id)[0]?.recoveryResolution?.executionState).toBe(
    'unverifiable'
  )
})
it('releases an unverified cancelled old turn without aborting or changing its replacement session', async () => {
  const f = await recoveryFixture('unverifiable')
  const original = f.repository.listDeliveries(f.event.id)[0]!
  const receipt = f.kernel.getWakeReceipt(original.wakeId!)!
  f.kernel.recordWakeReceipt({ ...receipt, state: 'cancelled', reason: 'room_operator_abandoned' })
  f.repository.putDelivery({
    ...original,
    status: 'failed',
    reason: 'room_operator_abandoned',
    nativeSessionRef: f.repository.getConversationBinding('room-a', 'agent-a')!.sessionRef
  })
  const saved = f.repository.getConversationBinding('room-a', 'agent-a')!
  f.repository.conversations.retire('room-a', 'agent-a')
  vi.mocked(f.adapter.createSession!).mockResolvedValue({
    runtimeSessionId: 'replacement-runtime',
    providerSessionId: 'replacement'
  })
  await f.conversations.open('room-a', 'agent-a')
  expect(f.recovery.reference('room-a', f.attention.id).sessionId).toBe(saved.sessionRef)
  await f.recovery.abandon('room-a', f.attention.id, {
    actor: { kind: 'agent', id: 'lead' },
    assertCurrent: () => {}
  })
  expect(f.repository.getConversationBinding('room-a', 'agent-a')).toMatchObject({
    status: 'active',
    sessionRef: 'replacement'
  })
  expect(f.adapter.abort).not.toHaveBeenCalled()
  expect(f.kernel.getWakeReceipt(original.wakeId!)?.reason).toBe(
    'room_recovery_abandoned_unverifiable'
  )
})
it('recovers a persisted explicit release if the process stopped before the kernel receipt write', async () => {
  const f = await recoveryFixture('unverifiable')
  const delivery = f.repository.listDeliveries(f.event.id)[0]!
  const write = vi.spyOn(f.kernel, 'recordWakeReceipt').mockImplementationOnce(() => {
    throw new Error('simulated receipt write interruption')
  })
  await expect(
    f.recovery.abandon('room-a', f.attention.id, {
      actor: { kind: 'agent', id: 'lead' },
      assertCurrent: () => undefined
    })
  ).rejects.toThrow('simulated receipt write interruption')
  write.mockRestore()
  expect(f.kernel.getWakeReceipt(delivery.wakeId!)?.state).toBe('unknown')
  expect(await f.recovery.settleExitedBusyWake('room-a', delivery.wakeId!)).toMatchObject({
    released: true,
    executionState: 'unverifiable'
  })
  expect(f.kernel.getWakeReceipt(delivery.wakeId!)?.reason).toBe(
    'room_recovery_abandoned_unverifiable'
  )
  expect(f.adapter.send).toHaveBeenCalledOnce()
})
