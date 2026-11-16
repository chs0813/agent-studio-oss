import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'
import { wakeRequest } from './room-v2-native-delivery-records'
import type { RoomRecoveryDecision } from './room-v2-abandon-recovery'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})

async function stuckRecovery() {
  const f = fixture()
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'hermes-receipt:known' })
  const conversations = new RoomV2NativeConversations(f.repository, {
    adapters: new Map([['hermes', f.adapter]]),
    resolveContext: f.resolveContext
  })
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
  await f.service.deliver(f.event)
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  const attention = f.repository.listAttentionItems('room-a', 'open')[0]
  if (!attention) {
    throw new Error('missing recovery attention')
  }
  return { ...f, recovery, attention, wakeId: wakeRequest(f.event).wakeId }
}

const operator = (): RoomRecoveryDecision => ({
  actor: { kind: 'operator', id: 'owner' },
  assertCurrent: () => {}
})

function memberLeft(f: Awaited<ReturnType<typeof stuckRecovery>>): void {
  f.repository.putMember({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId: 'agent-a',
    role: 'member',
    status: 'left',
    joinedAt: NOW,
    leftAt: NOW
  })
}

describe('operator close of an orphaned Room recovery', () => {
  it('closes the item of a member that left without touching its session', async () => {
    const f = await stuckRecovery()
    memberLeft(f)
    await expect(f.recovery.abandon('room-a', f.attention.id, operator())).resolves.toMatchObject({
      id: f.event.id
    })
    expect(f.repository.getAttentionItem('room-a', f.attention.id)).toMatchObject({
      status: 'resolved',
      recoveryResolution: { decision: 'abandon', released: true, actor: { kind: 'operator' } }
    })
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'failed',
      reason: 'room_recovery_member_left'
    })
    expect(f.kernel.getWakeReceipt(f.wakeId)?.state).toBe('failed')
    expect(f.adapter.abort).not.toHaveBeenCalled()
    expect(f.adapter.send).toHaveBeenCalledOnce()
  })

  it('closes an item whose original wake is no longer recoverable', async () => {
    const f = await stuckRecovery()
    const receipt = f.kernel.getWakeReceipt(f.wakeId)!
    f.kernel.recordWakeReceipt({ ...receipt, state: 'completed', updatedAt: NOW })
    await f.recovery.abandon('room-a', f.attention.id, operator())
    expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('resolved')
    expect(f.repository.listDeliveries(f.event.id)[0]?.reason).toBe('room_recovery_original_gone')
    expect(f.kernel.getWakeReceipt(f.wakeId)?.state).toBe('completed')
  })

  it('leaves agent decisions and recoverable items on the normal path', async () => {
    const f = await stuckRecovery()
    memberLeft(f)
    await expect(
      f.recovery.abandon('room-a', f.attention.id, {
        ...operator(),
        actor: { kind: 'agent', id: 'agent-b' }
      })
    ).rejects.toThrow('room_creation_member_inactive')
    expect(f.repository.getAttentionItem('room-a', f.attention.id)?.status).toBe('open')
  })
})
