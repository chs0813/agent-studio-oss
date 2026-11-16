import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { RoomV2QuotaRecovery } from './room-v2-quota-recovery'
import { StudioQuotaRecoveryMonitor } from '../studio-ops/studio-quota-recovery-monitor'

async function pausedRoom(supportsSendGuard = false) {
  const identity = nativeQuotaIdentity('hermes', 'account-a')!
  let paused = true
  const f = fixture(
    () => new Date(NOW),
    () => (paused ? { identity, observedAt: NOW } : null),
    supportsSendGuard
  )
  f.adapter.getQuotaIdentity = vi.fn(async () => identity)
  await f.service.deliver(f.event)
  const attention = f.repository.listAttentionItems('room-a')[0]!
  const preview = vi.fn(async () => ({
    items: [{ id: 'private-1', sessionId: 'private', text: 'queued task' }]
  }))
  const recover = vi.fn(async () => {
    paused = false
    return true
  })
  const recovery = new RoomV2QuotaRecovery(f.repository, f.conversations, f.service, {
    previewQuotaRecovery: preview,
    recoverQuota: recover
  })
  return { ...f, attention, identity, preview, recover, recovery }
}

it('previews the original message and private queue, then retries once without a new message', async () => {
  const f = await pausedRoom()
  expect(await f.recovery.preview('room-a', f.attention.id)).toEqual({
    roomTitle: 'Group',
    pausedAt: NOW,
    eventId: f.event.id,
    agentId: 'agent-a',
    text: 'Reply with OK',
    privateMessages: { items: [{ id: 'private-1', sessionId: 'private', text: 'queued task' }] }
  })
  expect(f.adapter.send).not.toHaveBeenCalled()
  const [a, b] = await Promise.all([
    f.recovery.resume('room-a', f.attention.id, ['private-1']),
    f.recovery.resume('room-a', f.attention.id, ['private-1'])
  ])
  expect(a).toEqual(b)
  expect(f.recover).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: 'stored-a' }),
    ['private-1'],
    f.identity
  )
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
  expect(f.repository.listDeliveries(f.event.id)).toHaveLength(2)
  expect(f.repository.listLatestMemberDeliveries('room-a')).toEqual([
    expect.objectContaining({ status: 'completed' })
  ])
  expect(
    f.repository.listEvents('room-a').events.filter((e) => e.actor.kind === 'operator')
  ).toHaveLength(1)
})

it('continues on the account signed in after a switch, releasing the exhausted account hold', async () => {
  const f = await pausedRoom()
  f.adapter.getQuotaIdentity = vi.fn(async () => nativeQuotaIdentity('hermes', 'account-b'))
  await f.recovery.resume('room-a', f.attention.id, [])
  expect(f.recover).toHaveBeenCalledWith(expect.anything(), [], f.identity)
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
  expect(f.repository.listLatestMemberDeliveries('room-a')).toEqual([
    expect.objectContaining({ status: 'completed' })
  ])
})

it('refuses another provider and leaves the held original untouched', async () => {
  const f = await pausedRoom()
  f.adapter.getQuotaIdentity = vi.fn(async () => nativeQuotaIdentity('claude', 'account-a'))
  await expect(f.recovery.resume('room-a', f.attention.id, [])).rejects.toThrow(
    'room_quota_identity_changed'
  )
  expect(f.recover).not.toHaveBeenCalled()
  expect(f.adapter.send).not.toHaveBeenCalled()
})

it('does not wait for the exhausted account reset once another account is signed in', async () => {
  const f = await pausedRoom()
  const delivery = f.repository.listDeliveries(f.event.id)[0]!
  f.repository.putDelivery({ ...delivery, quotaResetAt: '2999-01-01T00:00:00.000Z' })
  const monitor = new StudioQuotaRecoveryMonitor({
    settings: () => ({}),
    listCandidates: () => f.recovery.automaticCandidates(),
    preview: f.preview,
    recover: f.recover,
    held: () => false,
    onRecovered: vi.fn()
  })
  await monitor.tick()
  expect(f.recover).not.toHaveBeenCalled()
  f.adapter.getQuotaIdentity = vi.fn(async () => nativeQuotaIdentity('hermes', 'account-b'))
  await monitor.tick()
  expect(f.recover).toHaveBeenCalledTimes(1)
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
})

it('does not retry when the probe refuses recovery or when execution is uncertain', async () => {
  const f = await pausedRoom()
  f.recover.mockResolvedValueOnce(false)
  await expect(f.recovery.resume('room-a', f.attention.id, [])).rejects.toThrow(
    'native_quota_not_recovered'
  )
  const delivery = f.repository.listDeliveries(f.event.id)[0]!
  f.repository.putDelivery({ ...delivery, executionState: 'started' })
  expect(f.recovery.automaticCandidates()).toEqual([])
  await expect(f.recovery.preview('room-a', f.attention.id)).rejects.toThrow(
    'room_quota_retry_execution_unconfirmed'
  )
  expect(f.adapter.send).not.toHaveBeenCalled()
})

it('refuses a different credential prepared after the recovery probe, before provider execution', async () => {
  const f = await pausedRoom(true)
  let executed = false
  vi.spyOn(f.adapter, 'send').mockImplementation(async (_binding, _text, options) => {
    options?.beforeSend?.(nativeQuotaIdentity('hermes', 'switched-account')!)
    executed = true
    return { turnId: 'unexpected-turn' }
  })
  await f.recovery.resume('room-a', f.attention.id, [])
  expect(executed).toBe(false)
  expect(f.repository.listDeliveries(f.event.id)).toContainEqual(
    expect.objectContaining({
      status: 'failed',
      reason: 'room_quota_identity_changed'
    })
  )
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
})

it('automatically resumes held messages in original order with one account probe', async () => {
  const f = await pausedRoom()
  const second = f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'event-b',
    idempotencyKey: 'intent-b',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'second task',
    correlationId: 'correlation-b',
    createdAt: NOW
  }).event
  await f.service.deliver(second)
  const notify = vi.fn()
  const monitor = new StudioQuotaRecoveryMonitor({
    settings: () => ({}),
    listCandidates: () => f.recovery.automaticCandidates(),
    preview: f.preview,
    recover: f.recover,
    held: () => false,
    onRecovered: notify
  })
  await monitor.tick()
  expect(f.recover).toHaveBeenCalledTimes(1)
  expect(f.adapter.send).toHaveBeenCalledTimes(2)
  expect(vi.mocked(f.adapter.send).mock.calls[0]?.[1]).toContain('Reply with OK')
  expect(vi.mocked(f.adapter.send).mock.calls[1]?.[1]).toContain('second task')
  expect(f.repository.listQuotaHeldDeliveries()).toEqual([])
  expect(notify).toHaveBeenCalledWith('hermes', 3)
  await monitor.tick()
  expect(f.adapter.send).toHaveBeenCalledTimes(2)
})

it('continues interrupted work in the original session without replaying its task', async () => {
  const f = await pausedRoom()
  const held = f.repository.listDeliveries(f.event.id)[0]!
  f.repository.putDelivery({
    ...held,
    executionState: 'started',
    nativeSessionRef: 'stored-a',
    nativeTurnId: 'interrupted-turn'
  })
  expect(f.recovery.automaticCandidates()).toHaveLength(1)
  await f.recovery.resume('room-a', f.attention.id, ['private-1'])
  expect(f.adapter.send).toHaveBeenCalledTimes(1)
  expect(vi.mocked(f.adapter.send).mock.calls[0]![0]).toMatchObject({ sessionId: 'stored-a' })
  expect(vi.mocked(f.adapter.send).mock.calls[0]![1]).toContain('继续刚才被额度中断的工作')
  expect(vi.mocked(f.adapter.send).mock.calls[0]![1]).not.toContain('Reply with OK')
  expect(f.repository.listDeliveries(f.event.id)).toHaveLength(2)
})
