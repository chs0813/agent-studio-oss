import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { departmentDirectory, organizationOf } from '../studio-tickets/studio-ticket.fixture'
import { discussionReviewer } from '../../shared/studio-discussion-reviewer'
import { composeDiscussionReports } from './studio-discussion-reports'
import { watchDecisionMemos } from '../room-v2/room-v2-memo-autoapproval'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { studioApprovalsFor } from './studio-approval-runtime'

const repositories: RoomV2Repository[] = []
afterEach(() => {
  for (const repo of repositories.splice(0)) {
    repo.close()
  }
})
function fixture(needsOperator = false) {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  const now = new Date().toISOString()
  for (const id of ['room', 'home']) {
    repository.createRoom({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      kind: 'group',
      title: id,
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'owner' },
      createdAt: now,
      updatedAt: now
    })
  }
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'eng',
    role: 'moderator',
    status: 'active',
    joinedAt: now
  })
  const snapshot = organizationOf(departmentDirectory('room'))
  const forward = vi.fn(async () => {})
  const tickets = { openFromMemo: vi.fn(() => []) }
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => snapshot,
    forwardToPrivate: forward
  })
  const approvals = studioApprovalsFor(repository, { policy })
  const reports = composeDiscussionReports({
    repository,
    organization: () => snapshot,
    tickets,
    approvals
  })
  const stopAuto = watchDecisionMemos(repository, () => tickets, approvals)
  const request = repository.appendEvent({
    schemaVersion: 2,
    id: 'summary',
    idempotencyKey: 'summary',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    correlationId: 'start',
    targetAgentIds: ['eng'],
    sourceRef: { kind: 'discussion_summary', id: 'start' },
    discussionDecision: { startId: 'start', round: 2, reviewerAgentId: 'lead' },
    createdAt: now
  }).event
  const reply = repository.appendEvent({
    schemaVersion: 2,
    id: 'reply',
    idempotencyKey: 'reply',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'agent', id: 'eng' },
    correlationId: 'start',
    causationId: request.id,
    body: `\`\`\`studio-decision\n${JSON.stringify({
      conclusion: '推荐 A，交上级决定',
      disagreements: ['eng 建议 B'],
      items: [],
      departments: [],
      approval: { needsOperator, reason: needsOperator ? '涉及支出' : '日常讨论' }
    })}\n\`\`\``,
    createdAt: now
  }).event
  return {
    repository,
    snapshot,
    forward,
    tickets,
    reports,
    approvals,
    reply,
    close: () => {
      reports.close()
      stopAuto()
    }
  }
}

it('routes a report to the configured superior and requires explicit approval through the original memo owner', async () => {
  const f = fixture()
  expect(discussionReviewer(f.snapshot, 'eng')).toBe('lead')
  expect(f.repository.listEvents('room').events.some((event) => event.decisionMemoAction)).toBe(
    true
  )
  f.approvals.requestDecisionMemo(f.reply)
  expect(
    f.repository.listEvents('room').events.find((event) => event.decisionMemoAction)?.approvalRecord
      ?.route
  ).toMatchObject({ mode: 'superior', approverId: 'lead' })
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledOnce())
  expect(f.forward).toHaveBeenCalledWith(
    'lead',
    expect.stringContaining('原报告'),
    expect.any(String),
    'eng',
    expect.any(Function)
  )
  expect(f.tickets.openFromMemo).not.toHaveBeenCalled()
  const target = { roomId: 'room', eventId: f.reply.id }
  expect(() => f.reports.execute('studio_approve_discussion_report', target, 'eng')).toThrow(
    'studio_discussion_reviewer_denied'
  )
  expect(f.reports.execute('studio_read_discussion_report', target, 'lead')?.text).toContain(
    'eng 建议 B'
  )
  f.reports.execute('studio_approve_discussion_report', target, 'lead')
  expect(f.tickets.openFromMemo).toHaveBeenCalledOnce()
  expect(
    f.repository
      .listEvents('room')
      .events.some(
        (event) => event.body === 'room.memo.approved:reply' && event.actor.id === 'lead'
      )
  ).toBe(true)
  f.close()
})

it('preserves user-only decisions and revokes stale superior authority after organization changes', () => {
  const f = fixture(true)
  const target = { roomId: 'room', eventId: f.reply.id }
  expect(() => f.reports.execute('studio_approve_discussion_report', target, 'lead')).toThrow(
    'room_decision_memo_needs_operator'
  )
  f.snapshot.agents.find((agent) => agent.agentId === 'lead')!.disabled = true
  expect(() => f.reports.execute('studio_read_discussion_report', target, 'lead')).toThrow(
    'studio_discussion_reviewer_denied'
  )
  expect(f.tickets.openFromMemo).not.toHaveBeenCalled()
  f.close()
})

it('defers the chief and ambiguous reporting relationships to the user', () => {
  const f = fixture()
  const root = f.snapshot.organizationUnits.find((unit) => unit.parentId === null)!
  root.leadRoleId = 'dev-eng'
  expect(discussionReviewer(f.snapshot, 'eng')).toBeNull()
  expect(discussionReviewer(f.snapshot, 'other')).toBeNull()
  f.close()
})

it('resolves the superior in the same project scope and never substitutes another project holder', () => {
  const snapshot = organizationOf(departmentDirectory('room'))
  const engineer = snapshot.agents.find((agent) => agent.agentId === 'eng')!
  const lead = snapshot.agents.find((agent) => agent.agentId === 'lead')!
  engineer.assignments[0].projectId = 'project-a'
  lead.assignments[0].projectId = 'project-a'
  expect(discussionReviewer(snapshot, 'eng')).toBe('lead')
  lead.assignments[0].projectId = 'project-b'
  expect(discussionReviewer(snapshot, 'eng')).toBeNull()
})
