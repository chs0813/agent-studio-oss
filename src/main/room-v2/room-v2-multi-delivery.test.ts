import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'

function multiFixture() {
  const f = fixture()
  f.repository.putMember({ ...f.repository.listMembers('room-a')[0], agentId: 'agent-b' })
  const event = f.repository.appendEvent({
    schemaVersion: 2,
    id: 'multi-event',
    idempotencyKey: 'multi-intent',
    roomId: 'room-a',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    targetAgentIds: ['agent-a', 'agent-b'],
    body: '@everyone Reply',
    correlationId: 'multi-correlation',
    createdAt: NOW
  }).event
  let created = 0
  vi.mocked(f.adapter.createSession!).mockImplementation(async () => {
    created += 1
    return { runtimeSessionId: `runtime-${created}`, providerSessionId: `session-${created}` }
  })
  return { ...f, event }
}

it('delivers one shared message to two sessions and never repeats completed recipients', async () => {
  const f = multiFixture()
  vi.mocked(f.adapter.send).mockImplementation(async (binding) => {
    const turnId = `turn-${binding.sessionId}`
    const frame = f.frame('completed', `Reply ${binding.sessionId}`, turnId)
    f.emit({ ...frame, binding })
    return { turnId }
  })
  const receipts = await Promise.all(
    f.event.targetAgentIds!.map((target) => f.service.deliver(f.event, undefined, target))
  )
  expect(receipts.map((receipt) => receipt.state)).toEqual(['completed', 'completed'])
  expect(new Set(receipts.map((receipt) => receipt.wakeId)).size).toBe(2)
  const replies = f.repository
    .listEvents('room-a')
    .events.filter((event) => event.causationId === f.event.id)
  expect(replies.map((reply) => reply.actor.id).sort()).toEqual(['agent-a', 'agent-b'])
  expect(replies.every((reply) => reply.replyToMessageId === f.event.id)).toBe(true)
  await Promise.all(
    f.event.targetAgentIds!.map((target) => f.service.deliver(f.event, undefined, target))
  )
  expect(f.adapter.send).toHaveBeenCalledTimes(2)
  expect(f.repository.listDeliveries(f.event.id)).toHaveLength(2)
})

it('reconciles each unfinished recipient on restart without resending either', async () => {
  const f = multiFixture()
  vi.mocked(f.adapter.send).mockImplementation(async (binding) => ({
    turnId: `turn-${binding.sessionId}`
  }))
  const receipts = await Promise.all(
    f.event.targetAgentIds!.map((target) => f.service.deliver(f.event, undefined, target))
  )
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  expect(receipts.map((receipt) => f.kernel.getWakeReceipt(receipt.wakeId)?.state)).toEqual([
    'unknown',
    'unknown'
  ])
  expect(
    f.repository
      .listDeliveries(f.event.id)
      .map((delivery) => delivery.agentId)
      .sort()
  ).toEqual(['agent-a', 'agent-b'])
  expect(f.repository.listAttentionItems('room-a')).toHaveLength(2)
  expect(f.adapter.send).toHaveBeenCalledTimes(2)
})
