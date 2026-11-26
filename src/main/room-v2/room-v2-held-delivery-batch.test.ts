import { heldRetryRequest } from './room-v2-delivery-attempt'
import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'

function queuedMessages(f: ReturnType<typeof fixture>, agentMessage?: string) {
  const messages = [
    f.event,
    ...['second', 'third'].map(
      (name) =>
        f.repository.appendEvent({
          schemaVersion: 2,
          roomId: 'room-a',
          type: 'message',
          actor: {
            kind: name === agentMessage ? 'agent' : 'operator',
            id: name === agentMessage ? 'sender' : 'owner'
          },
          subjectAgentId: 'agent-a',
          correlationId: name,
          id: name,
          idempotencyKey: name,
          body: name === 'second' ? `long-body-${'长'.repeat(1800)}` : 'third-body',
          createdAt: new Date(Date.parse(NOW) + (name === 'second' ? 1000 : 2000)).toISOString()
        }).event
    )
  ]
  for (const event of messages) {
    f.repository.putDelivery({
      ...deliveryRecord(event, wakeRequest(event), 'held', NOW, 'room_target_busy'),
      executionState: 'not_started'
    })
  }
  return messages
}

it('limits held bodies to 1500 characters in one ordered turn with sender and timestamp', async () => {
  const f = fixture()
  const messages = queuedMessages(f)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledTimes(1))
  const text = vi.mocked(f.adapter.send).mock.calls[0]![1]
  for (const event of messages) {
    expect(text).toContain(event.body!.slice(0, 1_500))
    expect(text).toContain(event.createdAt)
  }
  expect(text).not.toContain(messages[1]!.body!)
  expect(text).toContain(`${messages[1]!.body!.slice(0, 1_500)}…`)
  expect(text.indexOf(messages[0]!.body!)).toBeLessThan(
    text.indexOf(messages[1]!.body!.slice(0, 1_500))
  )
  expect(text.indexOf(messages[1]!.body!.slice(0, 1_500))).toBeLessThan(
    text.indexOf(messages[2]!.body!)
  )
  expect(text).toContain('owner')
  for (const event of messages) {
    expect(f.repository.listDeliveries(event.id).some((item) => item.status === 'completed')).toBe(
      true
    )
  }
})

it('does not resend batch members after restarting and settles them with the batch result', async () => {
  const f = fixture()
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'batch-turn' })
  const messages = queuedMessages(f)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledTimes(1))
  await f.service.close()
  const restarted = new RoomV2NativeDelivery({
    settleExitedBusyWake: f.recovery.settleExitedBusyWake,
    repository: f.repository,
    conversations: f.conversations,
    kernel: f.kernel,
    coordinator: f.coordinator,
    now: () => new Date(NOW)
  })
  try {
    restarted.restoreBusyHeld()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
    const sources = messages.map((event) =>
      f.repository.listDeliveries(event.id).find((item) => item.batchDeliveryId)!
    )
    expect(sources.every(Boolean)).toBe(true)
    expect(new Set(sources.map((item) => item.batchDeliveryId)).size).toBe(1)
    const batch = f.repository.getDeliveryById(sources[0]!.batchDeliveryId!)!
    expect(() => f.repository.putDelivery({ ...sources[0]!, status: 'failed' })).toThrow(
      'room_delivery_batch_member'
    )
    f.repository.putDelivery({ ...batch, status: 'completed', nativeTurnId: 'batch-turn' })
    for (const source of sources) {
      expect(f.repository.getDeliveryById(source.id)).toMatchObject({
        status: 'completed',
        reason: 'room_answers_batched',
        nativeTurnId: 'batch-turn'
      })
    }
  } finally {
    await restarted.close()
  }
})

it('resumes a batch persisted before its native wake was created, without changing the batch ID', async () => {
  const f = fixture()
  const messages = queuedMessages(f)
  const members = messages.map((event) => f.repository.listDeliveries(event.id)[0]!)
  const last = members.at(-1)!
  const event = messages.at(-1)!
  const request = heldRetryRequest(
    event,
    f.repository.listDeliveries(event.id),
    last.attemptId,
    NOW
  )
  const leader = {
    ...deliveryRecord(event, request, 'pending', NOW),
    previousAttemptId: last.attemptId,
    attemptCreatedAt: request.createdAt
  }
  f.repository.createDeliveryBatch(leader, members)
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledTimes(1))
  expect(f.repository.getDeliveryById(leader.id)?.status).toBe('completed')
  for (const member of members) {
    expect(f.repository.getDeliveryById(member.id)?.batchDeliveryId).toBe(leader.id)
  }
})

it('settles every batch member when the original host fails before provider submission', async () => {
  // A guarded adapter that refuses before calling the send gate never reached the provider.
  const f = fixture(undefined, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const messages = queuedMessages(f)
  vi.mocked(f.adapter.send).mockRejectedValue(new Error('native_host_unavailable'))
  const members = messages.map((event) => f.repository.listDeliveries(event.id)[0]!)
  const receipt = await f.service.retryHeldBatch(members)
  expect(receipt.state).toBe('failed')
  for (const member of members) {
    expect(f.repository.getDeliveryById(member.id)?.status).toBe('failed')
  }
})

it.each(['second', 'third'])(
  'retains authorization for every message when the %s batch member is an Agent message',
  async (agentMessage) => {
    const f = fixture()
    const messages = queuedMessages(f, agentMessage)
    f.service.restoreBusyHeld()
    await vi.waitFor(() =>
      expect(
        f.repository
          .listDeliveries(messages.at(-1)!.id)
          .some((delivery) => delivery.status === 'failed')
      ).toBe(true)
    )
    for (const event of messages) {
      expect(
        f.repository.listDeliveries(event.id).some((delivery) => delivery.status === 'failed')
      ).toBe(true)
    }
    expect(f.adapter.send).not.toHaveBeenCalled()
  }
)
