import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'
import { RoomV2MemberSettlement } from './room-v2-member-settlement'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { startRoomUnknownInspection } from './room-v2-unknown-inspection'

async function unknown() {
  const f = fixture()
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'lost-turn' })
  await f.service.deliver(f.event)
  await f.service.close()
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('exited')
  f.adapter.abort = vi.fn().mockResolvedValue(undefined)
  f.adapter.readHistory = vi.fn().mockResolvedValue([
    {
      id: 'u',
      role: 'user',
      blocks: [{ type: 'text', text: 'Reply with OK' }],
      timestamp: Date.parse(NOW),
      source: 'hook'
    },
    {
      id: 'a',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'OK' }],
      timestamp: Date.parse(NOW),
      source: 'hook'
    }
  ])
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, f.conversations)
  const attention = f.repository.listAttentionItems('room-a')[0]!
  return { ...f, recovery, attention }
}

describe('automatic unknown Room recovery', () => {
  it('sends one courtesy retry of the original message and does not retry it again after restart', async () => {
    const f = await unknown()
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([])
    const ticks = new AutomationInspectionTicks()
    const delivery = new RoomV2NativeDelivery({
      settleExitedBusyWake: f.recovery.settleExitedBusyWake,
      repository: f.repository,
      kernel: f.kernel,
      coordinator: f.coordinator,
      conversations: f.conversations
    })
    let stop = startRoomUnknownInspection(
      ticks,
      f.repository,
      f.conversations,
      f.recovery,
      delivery
    )
    try {
      await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledTimes(2))
      expect(vi.mocked(f.adapter.send).mock.calls[1]?.[1]).toContain('如已处理请忽略。')
      expect(vi.mocked(f.adapter.send).mock.calls[1]?.[1]).toContain(f.event.body)
      await stop()
      await delivery.close()
      stop = startRoomUnknownInspection(ticks, f.repository, f.conversations, f.recovery, delivery)
      await vi.waitFor(() =>
        expect(
          f.repository.listDeliveries(f.event.id).find((item) => item.previousAttemptId)?.status
        ).toBe('failed')
      )
      expect(f.adapter.send).toHaveBeenCalledTimes(2)
    } finally {
      await stop()
      await delivery.close()
    }
  })
  it('records model preparation rejected before the native send gate as a definite failure', async () => {
    const f = fixture(undefined, undefined, true)
    vi.mocked(f.adapter.send).mockRejectedValue(new Error('grok_model_switch_unsupported'))
    const receipt = await f.service.deliver(f.event)
    expect(receipt.state).toBe('failed')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('failed')
    expect(
      f.repository.listAttentionItems('room-a').every((item) => item.category !== 'human_required')
    ).toBe(true)
  })
  it('does not classify an error after the native send gate as not sent', async () => {
    const f = fixture(undefined, undefined, true)
    vi.mocked(f.adapter.send).mockImplementation(async (_binding, _text, options) => {
      options!.beforeSend()
      throw new Error('transport_lost')
    })
    expect((await f.service.deliver(f.event)).state).toBe('unknown')
  })
  it('recovers a reply from the idle original session when exact receipts are unsupported', async () => {
    const f = await unknown()
    const reply = await f.recovery.recover('room-a', f.attention.id)
    expect(reply.body).toBe('OK')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('completed')
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })
  it('marks absence as one retryable hold of the same message', async () => {
    const f = await unknown()
    vi.mocked(f.adapter.readHistory!).mockResolvedValue([])
    await f.recovery.recover('room-a', f.attention.id)
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'room_history_absent',
      executionState: 'not_started'
    })
    await expect(f.recovery.recover('room-a', f.attention.id)).rejects.toThrow()
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })
  it('closes unverifiable history at one hour and retains the busy fence', async () => {
    const f = await unknown()
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('unverifiable')
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.parse(NOW) + 60 * 60_000))
    await f.recovery.recover('room-a', f.attention.id)
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'failed',
      reason: 'unverifiable'
    })
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(
      f.repository
        .listAttentionItems('room-a', 'open')
        .some((item) => item.category === 'delivery_failed')
    ).toBe(true)
  })
  it('requests cancellation but keeps the member fenced until the owner proves idle', async () => {
    const f = await unknown()
    vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('live')
    await f.recovery.abandon('room-a', f.attention.id)
    expect(f.adapter.abort).toHaveBeenCalledOnce()
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    const settlement = RoomV2MemberSettlement.attach(f.repository, f.conversations, f.recovery)
    await settlement.settle('room-a', 'agent-a')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    vi.mocked(f.adapter.inspectExecutionState!).mockResolvedValue('exited')
    await settlement.settle('room-a', 'agent-a')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.repository.listDeliveries(f.event.id)[0]?.reason).toBe('room_operator_abandoned')
  })
})
