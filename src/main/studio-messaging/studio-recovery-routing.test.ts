import { afterEach, expect, it, vi } from 'vitest'
import { fixture as nativeFixture, NOW } from '../room-v2/room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { RoomV2NativeRecovery } from '../room-v2/room-v2-native-recovery'
import { reconcileRoomNativeWakes } from '../room-v2/room-v2-restart-recovery'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioExecutionReviews } from './studio-execution-reviews'
import { approvalPolicyOrganization } from './studio-approval-policy.fixture'
import { readPendingRoomActions } from '../studio-ops/studio-pending-room-actions'

const close: (() => void)[] = []
afterEach(() => close.splice(0).forEach((fn) => fn()))
async function fixture(start = true) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  const f = nativeFixture()
  Object.assign(f.adapter, { inspectExecutionState: vi.fn(async () => 'unverifiable' as const) })
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'original-turn' })
  const conversations = new RoomV2NativeConversations(f.repository, {
    adapters: new Map([['hermes', f.adapter]]),
    resolveContext: f.resolveContext
  })
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
  const snapshot = approvalPolicyOrganization()
  snapshot.agents[0]!.agentId = 'agent-a'
  snapshot.agents.forEach((agent) =>
    agent.assignments.forEach((assignment) => {
      assignment.projectId = null
    })
  )
  snapshot.organizationUnits[0]!.roomId = 'room-a'
  const forward = vi.fn(async (_agentId: string) => ({ status: 'completed' as const }))
  const cancelForward = vi.fn()
  const policy = new StudioApprovalPolicyOwner({
    repository: f.repository,
    organization: () => snapshot,
    forwardToPrivate: forward,
    cancelForward
  })
  const approvals = new StudioApprovalQueue({
    repository: f.repository,
    policy,
    describeAgent: (id) => id,
    deliver: vi.fn(async () => undefined)
  })
  const owner = {
    nativeRecoveryReference: (room: string, id: string) => recovery.reference(room, id),
    reviewNativeRecovery: (room: string, id: string) => recovery.review(room, id),
    recoverNativeReply: (room: string, id: string) => recovery.recover(room, id),
    abandonNativeDelivery: (
      room: string,
      id: string,
      decision?: Parameters<typeof recovery.abandon>[2]
    ) => recovery.abandon(room, id, decision)
  }
  const reviews = new StudioExecutionReviews({ repository: f.repository, approvals, owner })
  close.push(() => {
    reviews.close()
  })
  await f.service.deliver(f.event)
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  if (start) {
    reviews.start()
  }
  return { ...f, snapshot, forward, policy, approvals, reviews, owner, cancelForward }
}
it('routes an employee unknown to its manager once and removes the duplicate user decision', async () => {
  const f = await fixture()
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  expect(f.forward.mock.calls[0]?.[0]).toBe('bob')
  expect(
    readPendingRoomActions(
      f.repository,
      (id) => id,
      () => true
    )
  ).toEqual([])
  expect(f.approvals.list()).toHaveLength(1)
  expect(f.approvals.list()[0]?.body).toContain('放弃无法核实')
  expect(f.approvals.canDecide('room-a', f.approvals.list()[0]!.attentionId, 'bob')).toBe(true)
  expect(f.adapter.send).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(f.reviews.hasActiveOperations).toBe(false))
})
it('applies the manager abandon decision through the original owner without resending', async () => {
  const f = await fixture()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  const entry = f.approvals.list()[0]!
  expect(() =>
    f.approvals.decide(
      { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
      'ceo'
    )
  ).toThrow('reviewer_denied')
  expect(
    f.approvals.decide(
      {
        roomId: entry.roomId,
        attentionId: entry.attentionId,
        decision: 'approve',
        note: '放弃无法核实的原结果'
      },
      'bob'
    )
  ).toBe('applied')
  await vi.waitFor(() =>
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  )
  expect(f.repository.listDeliveries(f.event.id)[0]?.recoveryResolution?.actor).toEqual({
    kind: 'agent',
    id: 'bob'
  })
  expect(f.adapter.send).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(f.reviews.hasActiveOperations).toBe(false))
})
it('closes an obsolete unknown after later native activity, without replaying it or keeping a user decision', async () => {
  const f = await fixture()
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  const original = f.repository.listDeliveries(f.event.id)[0]!
  const { sequence: _sequence, ...draft } = f.event
  const later = f.repository.appendEvent({
    ...draft,
    id: 'later-event',
    idempotencyKey: 'later-event',
    createdAt: '2026-10-12T01:00:00.000Z'
  }).event
  f.repository.putDelivery({
    ...original,
    id: 'later-delivery',
    eventId: later.id,
    wakeId: undefined,
    status: 'completed',
    nativeTurnId: 'later-turn',
    updatedAt: '2026-10-12T01:00:00.000Z'
  })
  f.approvals.reconcilePolicy()
  await vi.waitFor(() =>
    expect(f.repository.getDeliveryById(original.id)?.recoveryResolution?.decision).toBe(
      'superseded'
    )
  )
  expect(f.approvals.list()).toEqual([])
  expect(f.adapter.send).toHaveBeenCalledOnce()
  expect(f.repository.getDeliveryById(original.id)?.recoveryResolution?.evidenceEventId).toBe(
    'later-delivery'
  )
})

it('supersedes a newly observed live turn without aborting it or asking the user', async () => {
  const f = await fixture(false)
  Object.assign(f.adapter, { inspectExecutionState: vi.fn(async () => 'live' as const) })
  const original = f.repository.listDeliveries(f.event.id)[0]!
  const { sequence: _sequence, ...draft } = f.event
  const later = f.repository.appendEvent({
    ...draft,
    id: 'later-live',
    idempotencyKey: 'later-live',
    createdAt: '2026-10-12T01:00:00.000Z'
  }).event
  f.repository.putDelivery({
    ...original,
    id: 'later-live-delivery',
    eventId: later.id,
    wakeId: undefined,
    status: 'working',
    nativeTurnId: 'later-turn',
    updatedAt: '2026-10-12T01:00:00.000Z'
  })
  f.reviews.start()
  await vi.waitFor(() =>
    expect(f.repository.getDeliveryById(original.id)?.recoveryResolution).toMatchObject({
      decision: 'superseded',
      executionState: 'live',
      released: false
    })
  )
  expect(f.approvals.list()).toEqual([])
  expect(
    readPendingRoomActions(
      f.repository,
      (id) => id,
      () => true
    )
  ).toEqual([])
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
  expect(f.adapter.abort).not.toHaveBeenCalled()
})
it('preserves an operator recovery policy despite later activity', async () => {
  const f = await fixture(false)
  f.snapshot.approvalPolicy = {
    schemaVersion: 1,
    global: { unknown_result: { mode: 'operator' } },
    byRole: {}
  }
  const original = f.repository.listDeliveries(f.event.id)[0]!
  const { sequence: _sequence, ...draft } = f.event
  const later = f.repository.appendEvent({
    ...draft,
    id: 'later-policy',
    idempotencyKey: 'later-policy',
    createdAt: '2026-10-12T01:00:00.000Z'
  }).event
  f.repository.putDelivery({
    ...original,
    id: 'later-policy-delivery',
    eventId: later.id,
    wakeId: undefined,
    status: 'completed',
    nativeTurnId: 'later-policy-turn',
    updatedAt: '2026-10-12T01:00:00.000Z'
  })
  f.reviews.start()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  expect(f.repository.getDeliveryById(original.id)?.recoveryResolution).toBeUndefined()
  expect(
    readPendingRoomActions(
      f.repository,
      (id) => id,
      () => true
    )
  ).toHaveLength(1)
  expect(f.adapter.send).toHaveBeenCalledOnce()
})
it('does not reinterpret an old read-only execution-review approval as permission to abandon', async () => {
  const f = await fixture(false)
  const attention = f.repository
    .listAttentionItems('room-a')
    .find((item) => item.category === 'human_required')!
  const reference = f.recovery.reference('room-a', attention.id)
  const { executionReviewRequestId } = await import('./studio-approval-attention')
  const oldId = executionReviewRequestId(attention.id)
  const original = f.repository.appendEvent({
    schemaVersion: 2,
    id: oldId,
    idempotencyKey: oldId,
    roomId: 'room-a',
    type: 'approval',
    actor: { kind: 'agent', id: 'agent-a' },
    correlationId: attention.id,
    executionReviewAction: {
      ...reference,
      reviewedAt: NOW,
      review: {
        provider: reference.provider,
        outcome: 'unsupported',
        executionState: 'unverifiable',
        replyPreview: null
      }
    },
    body: '只核对原执行结果；禁止重发或创建新尝试',
    createdAt: '2026-08-30T08:00:00.000Z'
  }).event
  f.reviews.start()
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  const entry = f.approvals.list()[0]!
  const currentId = f.repository.getAttentionItem(entry.roomId, entry.attentionId)!.source.id
  expect(currentId).not.toBe(oldId)
  expect(f.repository.getEventById(entry.roomId, currentId)?.recoveryReference?.attentionId).toBe(
    attention.id
  )
  expect(entry.body).toContain('放弃无法核实')
  expect(f.repository.getEventById('room-a', oldId)).toEqual(original)
  expect(f.adapter.abort).not.toHaveBeenCalled()
})

it('replays a persisted recovery decision after reopening its original owner without another message', async () => {
  const f = await fixture()
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  const entry = f.approvals.list()[0]!
  f.reviews.close()
  f.approvals.decide(
    {
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve',
      note: '放弃无法核实的原结果'
    },
    'bob'
  )
  const reopened = new StudioExecutionReviews({
    repository: f.repository,
    approvals: f.approvals,
    owner: f.owner
  })
  close.push(() => reopened.close())
  reopened.start()
  await vi.waitFor(() =>
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  )
  expect(f.adapter.send).toHaveBeenCalledOnce()
  expect(f.adapter.abort).toHaveBeenCalledOnce()
})
