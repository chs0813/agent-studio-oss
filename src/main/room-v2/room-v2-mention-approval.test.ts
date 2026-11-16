import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'
import {
  closeStudioApprovals,
  studioApprovalsFor
} from '../studio-messaging/studio-approval-runtime'
import { StudioApprovalPolicyOwner } from '../studio-messaging/studio-approval-policy-owner'
import { registerRoomMentionApprovals } from './room-v2-mention-approval'
import {
  decideMentionGrantRequest,
  isPermissionMentionApproved,
  openMentionGrantRequest,
  openMentionPermissionRequest
} from './room-v2-mention-grant-requests'
import { stable } from './room-v2-native-delivery-records'
import { RoomV2EventDraftSchema } from '../../shared/room-v2-types'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture(mode: 'auto' | 'operator' | 'forbidden' = 'operator') {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => {
    closeStudioApprovals(repository)
    repository.close()
  })
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Team',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'member',
    status: 'active',
    membershipEpoch: 0,
    joinedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'b',
    role: 'member',
    status: 'active',
    membershipEpoch: 0,
    joinedAt: at
  })
  const reply = repository.appendEvent({
    schemaVersion: 2,
    id: 'reply',
    idempotencyKey: 'reply',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'agent', id: 'a' },
    correlationId: 'source',
    body: '@所有人 review this message',
    createdAt: at,
    permissionReceipt: {
      schemaVersion: 1,
      policyRevision: 4,
      projectId: null,
      invite: 'legacy',
      mentionAll: 'approval'
    }
  }).event
  const deliver = vi.fn(async () => {})
  const issueGrant = vi.fn((_input: unknown) => {})
  const route = vi.fn((_event: typeof reply) => {})
  let current = true
  const deps = {
    repository,
    issueGrant,
    route,
    now: () => new Date(),
    isAgentCurrent: () => current
  }
  const queue = registerRoomMentionApprovals(deps)
  studioApprovalsFor(repository, {
    deliver,
    describeAgent: (id) => id,
    policy: new StudioApprovalPolicyOwner({
      repository,
      forwardToPrivate: async () => {},
      organization: () => ({
        schemaVersion: 1,
        directoryRevision: 4,
        organizationUnits: [
          { id: 'dept', name: 'Department', kind: 'department' as const, parentId: null }
        ],
        roles: ['a', 'b'].map((id) => ({
          id,
          name: id,
          responsibilities: '',
          organizationUnitId: 'dept'
        })),
        agents: ['a', 'b'].map((id) => ({
          agentId: id,
          displayName: id,
          system: 'codex' as const,
          workspaceId: id,
          assignments: [{ projectId: null, roleIds: [id] }]
        })),
        approvalPolicy: {
          schemaVersion: 1,
          global: { mention_grant: { mode }, permission: { mode } },
          byRole: {}
        }
      })
    })
  })
  const entry = () => {
    const item = repository
      .listAttentionItems('room')
      .find((item) => item.id.startsWith('studio-approval-'))
    if (!item) {
      throw new Error('approval fixture missing')
    }
    return item
  }
  const decide = () =>
    queue.decide({ roomId: 'room', attentionId: entry().id, decision: 'approve' })
  return {
    repository,
    reply,
    queue,
    entry,
    decide,
    issueGrant,
    route,
    deliver,
    deps,
    disable: () => {
      current = false
    }
  }
}

it('applies automatic grants once without waking the requester or replaying on later ticks', () => {
  const f = fixture('auto')
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  expect(f.issueGrant).toHaveBeenCalledOnce()
  expect(f.issueGrant).toHaveBeenCalledWith(
    expect.objectContaining({ maxRoundTrips: 1, renewing: false })
  )
  expect(f.route).toHaveBeenCalledWith(f.reply)
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.queue.decision('room', f.entry().id)).toBe('approve')
  expect(f.repository.listRoomApprovalRecovery('room')).toHaveLength(0)
  f.queue.reconcilePolicy()
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  expect(f.issueGrant).toHaveBeenCalledOnce()
  expect(f.route).toHaveBeenCalledOnce()
})

it('applies exact-message @all approval without issuing a broader grant', () => {
  const f = fixture('auto')
  f.route.mockImplementation((reply) => {
    expect(isPermissionMentionApproved(f.repository, reply)).toBe(true)
  })
  openMentionPermissionRequest(f.repository, f.reply, new Date().toISOString())
  expect(f.route).toHaveBeenCalledOnce()
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
  expect(isPermissionMentionApproved(f.repository, f.reply)).toBe(true)
})

it('keeps policy-forbidden actions declined without applying any Room effect', () => {
  const f = fixture('forbidden')
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  expect(f.queue.decision('room', f.entry().id)).toBe('decline')
  expect(f.repository.listRoomApprovalRecovery('room')).toHaveLength(0)
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.route).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})

it('recovers a durable decision before any execution claim and repairs its pending projection', () => {
  const f = fixture()
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  const write = vi.spyOn(f.repository, 'putAttentionItem').mockImplementationOnce(() => {
    throw new Error('after_decision_crash')
  })
  expect(f.decide).toThrow('after_decision_crash')
  expect(f.issueGrant).not.toHaveBeenCalled()
  write.mockRestore()
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledOnce()
  expect(f.route).toHaveBeenCalledOnce()
  expect(f.queue.list()).toHaveLength(0)
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledOnce()
})

it('holds uncertain execution for review and does not retry from the decision or later ticks', () => {
  const f = fixture()
  f.issueGrant.mockImplementation(() => {
    throw new Error('owner_result_unknown')
  })
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  expect(f.decide()).toBe('applied')
  expect(f.entry()).toMatchObject({ category: 'human_required', status: 'open' })
  expect(f.decide).toThrow('studio_permission_original_execution_review_required')
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledOnce()
  expect(f.route).not.toHaveBeenCalled()
})

it('does not execute when saving the claim committed but the storage call failed', () => {
  const f = fixture()
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  const append = f.repository.appendEvent.bind(f.repository)
  const spy = vi.spyOn(f.repository, 'appendEvent').mockImplementation((input) => {
    const draft = RoomV2EventDraftSchema.parse(input)
    const result = append(input)
    if (draft.roomMentionExecution?.state === 'claimed') {
      throw new Error('claim_commit_unknown')
    }
    return result
  })
  f.decide()
  spy.mockRestore()
  expect(f.entry().category).toBe('human_required')
  f.queue.reconcilePolicy()
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.route).not.toHaveBeenCalled()
})

it.each(['disabled', 'rejoined'] as const)(
  'does not execute a pending approval for an Agent that is %s',
  (change) => {
    const f = fixture()
    openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
    if (change === 'disabled') {
      f.disable()
      registerRoomMentionApprovals({ ...f.deps, isAgentCurrent: () => true })
    } else {
      const member = f.repository.listMembers('room')[0]
      if (!member) {
        throw new Error('member fixture missing')
      }
      f.repository.putMember({ ...member, status: 'left', leftAt: new Date().toISOString() })
      f.repository.putMember({ ...member, status: 'active' })
    }
    f.decide()
    expect(f.entry().category).toBe('human_required')
    f.queue.reconcilePolicy()
    expect(f.issueGrant).not.toHaveBeenCalled()
    expect(f.route).not.toHaveBeenCalled()
  }
)

it('adopts legacy pending cards for an explicit operator decision, bypassing automatic policy', () => {
  const f = fixture('auto')
  const legacyId = stable('room-mention-grant', f.reply.id)
  const at = new Date().toISOString()
  f.repository.putAttentionItem({
    schemaVersion: 2,
    id: legacyId,
    roomId: 'room',
    source: { kind: 'event', id: f.reply.id },
    category: 'approval_required',
    status: 'open',
    createdAt: at,
    updatedAt: at
  })
  expect(
    decideMentionGrantRequest(f.deps, {
      roomId: 'room',
      attentionId: legacyId,
      decision: 'dismiss'
    })
  ).toBe('applied')
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.queue.decision('room', f.entry().id)).toBe('decline')
  expect(f.repository.listAttentionItems('room').find((item) => item.id === legacyId)?.status).toBe(
    'resolved'
  )
})

it('does not allow a public approval tool to forge a Room action reference', () => {
  const f = fixture()
  expect(() =>
    f.queue.request('a', 'room', {
      category: 'irreversible',
      title: 'x',
      detail: 'x',
      roomMentionAction: { schemaVersion: 1, kind: 'grant', replyId: 'reply', membershipEpoch: 0 }
    })
  ).toThrow()
  expect(f.queue.list()).toHaveLength(0)
  expect(f.issueGrant).not.toHaveBeenCalled()
})

it('refuses approval without an execution owner while still allowing the operator to decline', () => {
  const f = fixture()
  openMentionGrantRequest(f.repository, f.reply, new Date().toISOString())
  studioApprovalsFor(f.repository, { roomMentionDecided: undefined })
  expect(f.decide).toThrow('room_mention_approval_owner_unavailable')
  expect(f.queue.list()).toHaveLength(1)
  expect(f.queue.decide({ roomId: 'room', attentionId: f.entry().id, decision: 'decline' })).toBe(
    'applied'
  )
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.route).not.toHaveBeenCalled()
})

it('preserves the original idempotency key when approving a legacy pending grant', () => {
  const f = fixture('auto')
  const id = stable('room-mention-grant', f.reply.id)
  const at = new Date().toISOString()
  f.repository.putAttentionItem({
    schemaVersion: 2,
    id,
    roomId: 'room',
    source: { kind: 'event', id: f.reply.id },
    category: 'approval_required',
    status: 'open',
    createdAt: at,
    updatedAt: at
  })
  decideMentionGrantRequest(f.deps, { roomId: 'room', attentionId: id, decision: 'approve' })
  expect(f.issueGrant).toHaveBeenCalledWith(
    expect.objectContaining({ idempotencyKey: `mention-grant-${id}` })
  )
  expect(f.route).toHaveBeenCalledOnce()
  expect(
    decideMentionGrantRequest(f.deps, { roomId: 'room', attentionId: id, decision: 'approve' })
  ).toBe('already_handled')
  expect(f.issueGrant).toHaveBeenCalledOnce()
})

it('recovers a bounded batch of decisions without loading completed requests or replaying them', () => {
  const f = fixture()
  studioApprovalsFor(f.repository, { roomMentionDecided: () => {} })
  for (let i = 0; i < 101; i += 1) {
    const id = `reply-${i}`
    const reply = f.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: 'room',
      type: 'message',
      actor: { kind: 'agent', id: 'a' },
      correlationId: id,
      body: 'review',
      createdAt: new Date().toISOString()
    }).event
    const entry = f.queue.requestRoomMention(reply, {
      schemaVersion: 1,
      kind: 'grant',
      replyId: id,
      membershipEpoch: 0
    })
    f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  }
  expect(f.issueGrant).not.toHaveBeenCalled()
  expect(f.repository.listRoomApprovalRecovery('room')).toHaveLength(100)
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledTimes(100)
  expect(f.repository.listRoomApprovalRecovery('room')).toHaveLength(1)
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledTimes(101)
  expect(f.repository.listRoomApprovalRecovery('room')).toHaveLength(0)
  f.queue.reconcilePolicy()
  expect(f.issueGrant).toHaveBeenCalledTimes(101)
})
