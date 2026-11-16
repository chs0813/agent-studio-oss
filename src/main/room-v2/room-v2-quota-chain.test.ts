import { expect, it, vi } from 'vitest'
import { RoomNativeDeliveryEvents } from './room-v2-native-delivery-events'
import { RoomV2NativeTurn } from './room-v2-native-turn'
import { RoomV2NativeReplyBuffer } from './room-v2-native-reply-buffer'
import type { ActiveRoomDelivery } from './room-v2-native-delivery-types'
import {
  deliveryRecord,
  roomNativeRecordWriters,
  wakeRequest
} from './room-v2-native-delivery-records'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { RoomV2QuotaRecovery } from './room-v2-quota-recovery'
import { StudioQuotaRecoveryMonitor } from '../studio-ops/studio-quota-recovery-monitor'

it.each([false, true])(
  'recovers quota frames without identity in the original session (not started %s)',
  async (notStarted) => {
    const oldIdentity = nativeQuotaIdentity('hermes', 'old-account')!
    let identity = oldIdentity
    const f = fixture()
    f.adapter.getQuotaIdentity = vi.fn(async () => identity)
    vi.mocked(f.adapter.send).mockImplementationOnce(async () => {
      f.emit({
        ...f.frame('working', ''),
        quotaExhausted: true,
        ...(notStarted ? { quotaExecutionNotStarted: true as const } : {}),
        quotaResetAt: '2999-01-01T00:00:00.000Z'
      })
      return { turnId: 'turn-a' }
    })
    await f.service.deliver(f.event)
    expect(f.repository.listDeliveries(f.event.id)).toContainEqual(
      expect.objectContaining({
        status: 'held',
        reason: 'quota_exhausted',
        quotaIdentity: oldIdentity,
        executionState: notStarted ? 'not_started' : 'started'
      })
    )
    identity = nativeQuotaIdentity('hermes', 'new-account')!
    const recovery = new RoomV2QuotaRecovery(f.repository, f.conversations, f.service, {})
    const monitor = new StudioQuotaRecoveryMonitor({
      settings: () => ({}),
      listCandidates: () => recovery.automaticCandidates(),
      preview: async () => ({ items: [] }),
      recover: async () => true,
      held: () => false,
      onRecovered: vi.fn(),
      now: () => new Date(NOW)
    })
    await monitor.tick()
    expect(f.adapter.send).toHaveBeenCalledTimes(2)
    expect(vi.mocked(f.adapter.send).mock.calls[1]?.[0].sessionId).toBe('stored-a')
    expect(vi.mocked(f.adapter.send).mock.calls[1]?.[1]).toContain(
      notStarted ? 'Reply with OK' : '继续刚才被额度中断的工作'
    )
    expect(f.repository.listDeliveries(f.event.id)).toContainEqual(
      expect.objectContaining({ status: 'completed' })
    )
    await monitor.close()
  }
)

it.each(['left', 'closed'] as const)(
  'expires abandoned quota holds exactly once when the member or room is %s',
  (unavailable) => {
    const now = new Date(Date.parse(NOW) + 25 * 60 * 60_000)
    const f = fixture(() => now)
    f.repository.putDelivery({
      ...deliveryRecord(f.event, wakeRequest(f.event), 'held', NOW, 'quota_exhausted'),
      executionState: 'not_started'
    })
    if (unavailable === 'left') {
      f.repository.putMember({
        ...f.repository.listMembers('room-a')[0]!,
        status: 'left',
        leftAt: NOW
      })
    } else {
      f.repository.updateRoomWithEvent(
        { ...f.repository.getRoom('room-a')!, status: 'archived' },
        {
          schemaVersion: 2,
          roomId: 'room-a',
          id: 'close-room',
          idempotencyKey: 'close-room',
          type: 'system',
          body: 'closed',
          actor: { kind: 'operator', id: 'owner' },
          createdAt: NOW,
          correlationId: 'close-room'
        }
      )
    }
    f.repository.expireHeldDeliveries(now, () => false)
    f.repository.expireHeldDeliveries(now, () => false)
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('cancelled')
    expect(
      f.repository.listEvents('room-a').events.filter((e) => e.body?.includes('过期未投递'))
    ).toHaveLength(1)
  }
)

it('keeps quota execution without a turn ID or not-started proof unknown and never replays the task', async () => {
  const f = fixture()
  const identity = nativeQuotaIdentity('hermes', 'actual-sending-account')!
  f.adapter.getQuotaIdentity = vi.fn(async () => identity)
  const opened = await f.conversations.open('room-a', 'agent-a')
  const request = wakeRequest(f.event)
  f.kernel.requestWake(request)
  const records = roomNativeRecordWriters(f.kernel, f.repository, () => new Date(NOW))
  records.record(request, 'starting', {
    transport: 'native_session',
    runtimeId: opened.runtimeSessionId,
    sessionId: opened.binding.sessionId
  })
  const active: ActiveRoomDelivery = {
    event: f.event,
    request,
    opened,
    turn: new RoomV2NativeTurn(() => {}),
    reply: new RoomV2NativeReplyBuffer(),
    remove: () => {},
    readQuotaIdentity: () => identity
  }
  const activeDeliveries = new Map([[request.wakeId, active]])
  const events = new RoomNativeDeliveryEvents(
    {
      repository: f.repository,
      kernel: f.kernel,
      coordinator: f.coordinator,
      conversations: f.conversations,
      settleExitedBusyWake: () => Promise.reject(new Error('unused in quota chain'))
    },
    activeDeliveries,
    records,
    () => new Date(NOW),
    (wakeId) => {
      activeDeliveries.delete(wakeId)
    }
  )
  events.onEvent(active, { binding: opened.binding, error: 'rate_limit', quotaExhausted: true })
  expect.soft(f.kernel.getWakeReceipt(request.wakeId)?.state).toBe('unknown')
  expect.soft(f.repository.listDeliveries(f.event.id)[0]?.executionState).not.toBe('not_started')
  const recovery = new RoomV2QuotaRecovery(f.repository, f.conversations, f.service, {})
  const candidates = recovery.automaticCandidates()
  expect.soft(candidates).toEqual([])
  for (const candidate of candidates) {
    await candidate.resume?.()
  }
  expect(f.adapter.send).not.toHaveBeenCalled()
  expect(f.repository.listAttentionItems('room-a')).toContainEqual(
    expect.objectContaining({ status: 'open' })
  )
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
})
