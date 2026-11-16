import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { room, member } from '../studio-tickets/studio-ticket.fixture'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioExecutionReviews } from './studio-execution-reviews'
import { approvalPolicyOrganization } from './studio-approval-policy.fixture'
import { readPendingRoomActions } from '../studio-ops/studio-pending-room-actions'

const close: (() => void)[] = []
afterEach(() => close.splice(0).forEach((fn) => fn()))
function fixture(sensitive = false, systemSource = false) {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom(room('attention-room'))
  repository.putMember(member('attention-room', 'alice'))
  const snapshot = approvalPolicyOrganization()
  snapshot.agents.forEach((agent) =>
    agent.assignments.forEach((assignment) => {
      assignment.projectId = null
    })
  )
  const forward = vi.fn(async (_agentId: string) => undefined)
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => snapshot,
    forwardToPrivate: forward
  })
  const deliver = vi.fn(async () => undefined)
  const approvals = new StudioApprovalQueue({
    repository,
    policy,
    deliver,
    describeAgent: (id) => id
  })
  const source = repository.appendEvent({
    schemaVersion: 2,
    id: 'original-operation',
    idempotencyKey: 'original-operation',
    roomId: 'attention-room',
    type: sensitive ? 'approval' : 'system',
    actor: systemSource ? { kind: 'operator', id: 'user' } : { kind: 'agent', id: 'alice' },
    ...(systemSource ? { subjectAgentId: 'alice' } : {}),
    correlationId: 'operation',
    body: sensitive ? '隐私调用结果未知' : '讨论需要负责人处理',
    ...(sensitive
      ? {
          approvalRecord: policy.prepare({
            category: 'privacy',
            agentId: 'alice',
            roomId: 'attention-room',
            requestId: 'original-operation'
          })
        }
      : {}),
    createdAt: '2026-11-07T00:00:00.000Z'
  }).event
  repository.putAttentionItem({
    schemaVersion: 2,
    id: 'original-attention',
    roomId: source.roomId,
    category: 'human_required',
    status: 'open',
    source: { kind: 'event', id: source.id },
    createdAt: source.createdAt,
    updatedAt: source.createdAt
  })
  const owner = {
    nativeRecoveryReference: vi.fn(() => {
      throw new Error('room_recovery_attention_missing')
    }),
    reviewNativeRecovery: vi.fn(async () => {
      throw new Error('not a native turn')
    }),
    recoverNativeReply: vi.fn(async () => {
      throw new Error('not a native turn')
    }),
    abandonNativeDelivery: vi.fn(async () => source)
  }
  const reviews = new StudioExecutionReviews({ repository, approvals, owner })
  close.push(() => {
    reviews.close()
    repository.close()
  })
  reviews.start()
  return { repository, approvals, owner, reviews, forward, deliver }
}
it('routes a non-native human-required item to the manager once without a user pending card', async () => {
  const f = fixture()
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
  f.approvals.reconcilePolicy()
  await new Promise((resolve) => setImmediate(resolve))
  expect(f.forward).toHaveBeenCalledOnce()
})
it('lets the responsible manager close the reminder without replaying the original business operation', async () => {
  const f = fixture()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  const entry = f.approvals.list()[0]!
  f.approvals.decide(
    {
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve',
      note: '已接手核查原记录'
    },
    'bob'
  )
  await vi.waitFor(() =>
    expect(f.repository.getAttentionItem('attention-room', 'original-attention')).toMatchObject({
      status: 'resolved',
      recoveryResolution: { actor: { id: 'bob' }, released: false }
    })
  )
  expect(f.owner.abandonNativeDelivery).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})
it('keeps privacy recovery with the operator instead of exposing it to a manager or auto-closing it', async () => {
  const f = fixture(true)
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  const entry = f.approvals.list()[0]!
  expect(f.approvals.canDecide(entry.roomId, entry.attentionId, 'bob')).toBe(false)
  expect(
    readPendingRoomActions(
      f.repository,
      (id) => id,
      () => true
    )
  ).toHaveLength(1)
  expect(f.forward).not.toHaveBeenCalled()
  expect(f.repository.getAttentionItem('attention-room', 'original-attention')?.status).toBe('open')
})

it('uses the responsible member recorded by the original owner when a system item was authored by the user', async () => {
  const f = fixture(false, true)
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  expect(f.forward.mock.calls[0]?.[0]).toBe('bob')
  expect(
    readPendingRoomActions(
      f.repository,
      (id) => id,
      () => true
    )
  ).toEqual([])
})
