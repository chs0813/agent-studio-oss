import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import type { StudioApprovalPolicy } from '../../shared/studio-approval-policy'
import {
  registerDecisionMemoApprovals,
  decideDecisionMemo,
  type StudioMemoTicketOwner
} from '../room-v2/room-v2-memo-approval'
import { approveDecisionMemo } from '../room-v2/room-v2-decision-memo'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../shared/studio-decision-memo'
import { readPendingRoomActions } from '../studio-ops/studio-pending-room-actions'

const cleanups: (() => void)[] = []
it.each(['operator', 'superior'] as const)(
  'projects a routed memo once for its %s approver',
  (mode) => {
    const f =
      mode === 'operator' ? fixture('operator') : fixture(undefined, false, 'legacy-reviewer')
    const entry = f.approvals.requestDecisionMemo(f.reply)
    const pending = readPendingRoomActions(
      f.repository,
      (id) => id,
      () => false
    )
    expect(pending.map((a) => a.id)).toEqual(mode === 'operator' ? [entry.attentionId] : [])
  }
)
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture(
  mode?: 'auto' | 'operator' | 'forbidden',
  needsOperator = false,
  reviewerAgentId?: string
) {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'user' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'author',
    role: 'moderator',
    status: 'active',
    joinedAt: at
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'summary',
    idempotencyKey: 'summary',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'user' },
    correlationId: 'discussion',
    sourceRef: { kind: 'discussion_summary', id: 'start' },
    ...(reviewerAgentId
      ? { discussionDecision: { startId: 'start', reviewerAgentId, round: 1 } }
      : {}),
    targetAgentIds: ['author'],
    createdAt: at
  })
  const reply = repository.appendEvent({
    schemaVersion: 2,
    id: 'report',
    idempotencyKey: 'report',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'agent', id: 'author' },
    correlationId: 'discussion',
    causationId: 'summary',
    body: [
      '```studio-decision',
      JSON.stringify({
        conclusion: 'Plan',
        items: [],
        departments: [],
        disagreements: [],
        approval: { needsOperator, reason: 'Original report' }
      }),
      '```'
    ].join('\n'),
    createdAt: at
  }).event
  const approvalPolicy: StudioApprovalPolicy | undefined = mode
    ? { schemaVersion: 1, global: { decision_memo: { mode } }, byRole: {} }
    : undefined
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => ({
      schemaVersion: 1,
      directoryRevision: 1,
      organizationUnits: [],
      roles: [],
      agents: [],
      approvalPolicy
    }),
    forwardToPrivate: vi.fn(async () => {})
  })
  const deliver = vi.fn(async () => {})
  const decided = vi.fn()
  const approvals = new StudioApprovalQueue({
    repository,
    policy,
    deliver,
    describeAgent: (id) => id,
    decisionMemoDecided: decided
  })
  return { repository, reply, approvals, deliver, decided }
}

it('keeps the original designated legacy memo reviewer even without an organization-chain role', () => {
  const f = fixture(undefined, false, 'legacy-reviewer')
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => null, f.approvals))
  const entry = f.approvals.requestDecisionMemo(f.reply)
  expect(() =>
    f.approvals.decide(
      { roomId: 'room', attentionId: entry.attentionId, decision: 'approve' },
      'author'
    )
  ).toThrow()
  expect(
    f.approvals.decide(
      { roomId: 'room', attentionId: entry.attentionId, decision: 'approve' },
      'legacy-reviewer'
    )
  ).toBe('applied')
})

it('routes a legacy self-approved report through the original queue without waking its author', () => {
  const f = fixture()
  const entry = f.approvals.requestDecisionMemo(f.reply)
  expect(entry.status).toBe('resolved')
  expect(f.decided).toHaveBeenCalledOnce()
  expect(f.deliver).not.toHaveBeenCalled()
  const request = f.repository.getEventById(
    'room',
    f.repository.listAttentionItems('room')[0]?.source.id ?? ''
  )
  expect(request).toMatchObject({
    approvalRecord: { kind: 'decision_memo', route: { mode: 'auto', source: 'legacy' } },
    decisionMemoAction: { schemaVersion: 1, replyId: 'report', summaryRequestId: 'summary' }
  })
  f.approvals.requestDecisionMemo(f.reply)
  expect(f.decided).toHaveBeenCalledOnce()
})

it('retains an original user-only report boundary even when ordinary memos are automatic', () => {
  const f = fixture('auto', true)
  const entry = f.approvals.requestDecisionMemo(f.reply)
  expect(entry.status).toBe('open')
  expect(f.decided).not.toHaveBeenCalled()
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  expect(f.decided).toHaveBeenCalledOnce()
  expect(f.deliver).not.toHaveBeenCalled()
})

it('applies a forbidden memo policy instead of the old self-approval branch', () => {
  const f = fixture('forbidden')
  const entry = f.approvals.requestDecisionMemo(f.reply)
  expect(f.approvals.decision('room', entry.attentionId)).toBe('decline')
  expect(f.decided).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'decline')
  expect(f.deliver).not.toHaveBeenCalled()
})

it('keeps a report from a business proposal with the user even if ordinary memos are automatic', () => {
  const f = fixture('auto')
  f.repository.appendEvent({
    schemaVersion: 2,
    id: 'start',
    idempotencyKey: 'start',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'user' },
    correlationId: 'discussion',
    sourceRef: { kind: 'proposal', id: 'proposal-ticket' },
    createdAt: new Date().toISOString()
  })
  expect(f.approvals.requestDecisionMemo(f.reply).status).toBe('open')
  expect(f.decided).not.toHaveBeenCalled()
})

it('allows declining without an execution owner but requires that owner before approval', () => {
  const f = fixture('operator')
  registerDecisionMemoApprovals(f.repository, () => null, f.approvals)()
  const entry = f.approvals.requestDecisionMemo(f.reply)
  expect(() =>
    f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toThrow('studio_decision_memo_owner_unavailable')
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  expect(f.approvals.decision('room', entry.attentionId)).toBe('decline')
})

it('does not accept a caller-edited report as the original source', () => {
  const f = fixture()
  expect(() => f.approvals.requestDecisionMemo({ ...f.reply, body: 'forged' })).toThrow(
    'source_invalid'
  )
})

it('runs the original memo and ticket owner once and preserves the actual decision actor', () => {
  const f = fixture('operator')
  const owner = { openFromMemo: vi.fn(() => []) }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  const target = { roomId: 'room', eventId: f.reply.id }
  decideDecisionMemo(f.repository, f.approvals, target)
  decideDecisionMemo(f.repository, f.approvals, target)
  expect(owner.openFromMemo).toHaveBeenCalledOnce()
  expect(f.repository.listEvents('room').events).toContainEqual(
    expect.objectContaining({
      body: `${DECISION_MEMO_APPROVED_PREFIX}${f.reply.id}`,
      actor: { kind: 'operator', id: 'studio:local-user' }
    })
  )
  expect(f.deliver).not.toHaveBeenCalled()
})

it('closes a declined report without creating tickets or forwarding a new author turn', () => {
  const f = fixture('forbidden')
  const owner = { openFromMemo: vi.fn(() => []) }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  f.approvals.requestDecisionMemo(f.reply)
  expect(owner.openFromMemo).not.toHaveBeenCalled()
  expect(f.repository.listPendingDecisionMemoEvents()).toEqual([])
  expect(f.deliver).not.toHaveBeenCalled()
})

it('holds a partially executed memo for review rather than retrying its ticket effects', () => {
  const f = fixture('operator')
  const owner = {
    openFromMemo: vi.fn(() => {
      throw new Error('partial ticket result')
    })
  }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  const target = { roomId: 'room', eventId: f.reply.id }
  expect(() => decideDecisionMemo(f.repository, f.approvals, target)).toThrow(
    'execution_requires_review'
  )
  f.approvals.reconcilePolicy()
  expect(() => decideDecisionMemo(f.repository, f.approvals, target)).toThrow(
    'original_execution_review_required'
  )
  expect(owner.openFromMemo).toHaveBeenCalledOnce()
  expect(f.repository.listAttentionItems('room')[0]).toMatchObject({
    category: 'human_required',
    status: 'open'
  })
})

it('recovers a stored decision with no claim through the original queue tick', () => {
  const f = fixture('operator')
  const entry = f.approvals.requestDecisionMemo(f.reply)
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  const owner = { openFromMemo: vi.fn(() => []) }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  f.approvals.reconcilePolicy()
  f.approvals.reconcilePolicy()
  expect(owner.openFromMemo).toHaveBeenCalledOnce()
})

it('does not replay a prior memo execution claim after recovery', () => {
  const f = fixture('operator')
  const entry = f.approvals.requestDecisionMemo(f.reply)
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  const requestId = f.repository.listAttentionItems('room')[0]?.source.id ?? ''
  f.repository.appendEvent({
    schemaVersion: 2,
    id: `${requestId}:memo-claim`,
    idempotencyKey: `${requestId}:memo-claim`,
    roomId: 'room',
    type: 'system',
    actor: { kind: 'system', id: 'studio:decision-memo' },
    correlationId: requestId,
    decisionMemoExecution: {
      schemaVersion: 1,
      requestId,
      replyId: f.reply.id,
      decisionId: 'prior-decision',
      state: 'claimed'
    },
    createdAt: new Date().toISOString()
  })
  const owner = { openFromMemo: vi.fn(() => []) }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  f.approvals.reconcilePolicy()
  expect(owner.openFromMemo).not.toHaveBeenCalled()
  expect(f.repository.listAttentionItems('room')[0]).toMatchObject({ category: 'human_required' })
})

it('waits without claiming until the original ticket owner is ready', () => {
  const f = fixture('operator')
  let owner: StudioMemoTicketOwner | null = null
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  const entry = f.approvals.requestDecisionMemo(f.reply)
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  expect(f.repository.listEvents('room').events.some((event) => event.decisionMemoExecution)).toBe(
    false
  )
  const openFromMemo = vi.fn(() => [])
  owner = { openFromMemo }
  f.approvals.reconcilePolicy()
  expect(openFromMemo).toHaveBeenCalledOnce()
})

it('does not let an old registration cleanup disconnect the current domain owner', () => {
  const f = fixture('operator')
  const old = { openFromMemo: vi.fn(() => []) }
  const current = { openFromMemo: vi.fn(() => []) }
  const stopOld = registerDecisionMemoApprovals(f.repository, () => old, f.approvals)
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => current, f.approvals))
  stopOld()
  decideDecisionMemo(f.repository, f.approvals, { roomId: 'room', eventId: f.reply.id })
  expect(old.openFromMemo).not.toHaveBeenCalled()
  expect(current.openFromMemo).toHaveBeenCalledOnce()
})

it('validates the original approval event even when the memo already has an approval marker', () => {
  const f = fixture('operator')
  const owner = { openFromMemo: vi.fn(() => []) }
  cleanups.push(registerDecisionMemoApprovals(f.repository, () => owner, f.approvals))
  const target = { roomId: 'room', eventId: f.reply.id }
  decideDecisionMemo(f.repository, f.approvals, target)
  const decision = f.repository
    .listEvents('room')
    .events.find((event) => event.approvalRecord?.decision === 'approve')
  expect(decision).toBeDefined()
  if (!decision) {
    throw new Error('decision fixture missing')
  }
  expect(() =>
    approveDecisionMemo(f.repository, target, new Date(), {
      approvalEvent: { ...decision, id: 'forged' }
    })
  ).toThrow('approval_reference_invalid')
})
