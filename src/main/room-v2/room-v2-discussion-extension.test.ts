import { StudioApprovalPolicyOwner } from '../studio-messaging/studio-approval-policy-owner'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../shared/studio-decision-memo'
import { expect, it, vi } from 'vitest'
import { agenda, setupDiscussionStages } from './room-v2-discussion-stage.fixture'
import { prepareDiscussionExtension } from './room-v2-discussion-extensions'
import { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'

async function conclusion(automatic = false) {
  const f = await setupDiscussionStages()
  f.reply('a', 'A')
  f.reply('b', 'B')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(4))
  f.reply('a', agenda)
  await vi.waitFor(() => expect(f.turns()).toHaveLength(6))
  f.reply('a', '【事项1：同意】\n【事项2：需继续讨论】依赖未确认')
  f.reply('b', '(pass)')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(7))
  f.reply(
    'a',
    '```studio-discussion-review\n{"decisions":[{"issueId":"2","continue":true,"reason":"需要确认"}]}\n```'
  )
  await vi.waitFor(() => expect(f.turns()).toHaveLength(9))
  f.reply('a', '依赖仍未确认')
  f.reply('b', '(pass)')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(10))
  let now = new Date()
  const approvals = new StudioApprovalQueue({
    repository: f.runtime.repository,
    describeAgent: (id) => id,
    deliver: vi.fn(),
    now: () => now,
    ...(automatic
      ? {
          policy: new StudioApprovalPolicyOwner({
            repository: f.runtime.repository,
            organization: () => ({
              schemaVersion: 1,
              directoryRevision: 1,
              organizationUnits: [],
              roles: [],
              agents: []
            }),
            forwardToPrivate: async () => undefined
          })
        }
      : {}),
    prepareDiscussion: (agent, room, request) =>
      prepareDiscussionExtension(
        {
          repository: f.runtime.repository,
          reviewer: () => 'upper',
          maxRounds: 2,
          approvalHours: 24,
          now
        },
        room,
        agent,
        request
      ),
    discussionReviewer: () => 'upper',
    discussionDecided: (request) => f.runtime.discussion?.reconcileExtensions(request.roomId)
  })
  const request = (rounds = 1) =>
    approvals.request('a', 'room-a', {
      category: 'discussion',
      title: '请求继续确认依赖',
      detail: '依赖方还没有回复，需要继续核实',
      discussion: { startId: 'discussion', issueIds: ['2'], rounds }
    })
  return {
    ...f,
    approvals,
    request,
    advance: () => {
      now = new Date(now.getTime() + 25 * 3_600_000)
    }
  }
}

it('requires the assigned superior and waits for the host turn before resuming exact approved issues', async () => {
  const f = await conclusion()
  const entry = f.request(2)
  expect(f.request(2).attentionId).toBe(entry.attentionId)
  const input = { roomId: 'room-a', attentionId: entry.attentionId, decision: 'approve' }
  expect(() => f.approvals.decide(input, 'a')).toThrow('studio_discussion_reviewer_denied')
  expect(f.approvals.decide(input, 'upper')).toBe('applied')
  expect(f.turns()).toHaveLength(10)
  f.reply('a', '已申请，等待审批结果')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(12))
  const fourth = f.events().findLast((event) => event.sourceRef?.kind === 'discussion_round')!
  expect(fourth.discussionIssues).toEqual(['2'])
  expect(fourth.body).not.toContain('事项1')
  expect(fourth.discussionContinuation?.throughRound).toBe(5)
  f.reply('a', '继续核实')
  f.reply('b', '(pass)')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(14))
  f.reply('a', '已经确认')
  f.reply('b', '(pass)')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(15))
  expect(f.approvals.decide(input, 'upper')).toBe('already_handled')
  f.runtime.discussion?.reconcileExtensions('room-a')
  expect(f.turns()).toHaveLength(15)
})

it.each(['decline', 'timeout'] as const)(
  'reports unresolved dissent after extension %s without opening round 4',
  async (outcome) => {
    const f = await conclusion()
    const entry = f.request()
    if (outcome === 'timeout') {
      f.advance()
    }
    f.approvals.decide(
      {
        roomId: 'room-a',
        attentionId: entry.attentionId,
        decision: outcome === 'timeout' ? 'approve' : 'decline'
      },
      'upper'
    )
    f.reply('a', '等待审批结果')
    await vi.waitFor(() => expect(f.turns()).toHaveLength(11))
    expect(f.events().filter((event) => event.sourceRef?.kind === 'discussion_round')).toHaveLength(
      2
    )
    expect(
      f.events().findLast((event) => event.sourceRef?.kind === 'discussion_summary')?.body
    ).toContain('未决分歧')
    expect(f.approvals.list()).toHaveLength(0)
    if (outcome === 'timeout') {
      expect(f.events().some((event) => event.actor.id === 'studio:approval-timeout')).toBe(true)
    }
  }
)

it('rejects requests for resolved issues or rounds beyond the configured cap', async () => {
  const f = await conclusion()
  const prepare = (issueIds: string[], rounds: number) =>
    prepareDiscussionExtension(
      {
        repository: f.runtime.repository,
        reviewer: () => null,
        maxRounds: 1,
        approvalHours: 24,
        now: new Date()
      },
      'room-a',
      'a',
      { startId: 'discussion', issueIds, rounds }
    )
  expect(() => prepare(['1'], 1)).toThrow('discussion_extension_out_of_scope')
  expect(() => prepare(['2'], 2)).toThrow('discussion_extension_out_of_scope')
})

it('does not bypass the message cap when an extra round is approved', async () => {
  const f = await conclusion()
  const entry = f.request()
  const room = f.runtime.repository.getRoom('room-a')!
  f.runtime.repository.updateRoomWithEvent(
    { ...room, discussionMaxMessages: 1 },
    {
      schemaVersion: 2,
      id: 'lower-cap',
      idempotencyKey: 'lower-cap',
      roomId: room.id,
      type: 'system',
      actor: { kind: 'operator', id: 'owner' },
      correlationId: 'settings',
      body: 'room.updated',
      createdAt: new Date().toISOString()
    }
  )
  f.approvals.decide(
    { roomId: room.id, attentionId: entry.attentionId, decision: 'approve' },
    'upper'
  )
  f.reply('a', '等待审批')
  await vi.waitFor(() =>
    expect(
      f.runtime.repository.listAttentionItems(room.id).some((item) => item.status === 'open')
    ).toBe(true)
  )
  f.runtime.discussion?.reconcileExtensions(room.id)
  expect(f.events().some((event) => event.discussionContinuation)).toBe(false)
})

it('rejects an extension after the original report has already been approved', async () => {
  const f = await conclusion()
  const summary = f.events().findLast((event) => event.sourceRef?.kind === 'discussion_summary')!
  f.reply('a', 'final report')
  await vi.waitFor(() =>
    expect(
      f.events().some((event) => event.causationId === summary.id && event.actor.kind === 'agent')
    ).toBe(true)
  )
  const report = f
    .events()
    .findLast((event) => event.causationId === summary.id && event.actor.kind === 'agent')!
  f.runtime.repository.appendEvent({
    schemaVersion: 2,
    id: 'approved-report',
    idempotencyKey: 'approved-report',
    roomId: 'room-a',
    type: 'system',
    actor: { kind: 'operator', id: 'owner' },
    correlationId: 'discussion',
    body: `${DECISION_MEMO_APPROVED_PREFIX}${report.id}`,
    createdAt: new Date().toISOString()
  })
  expect(() => f.request()).toThrow('discussion_report_already_approved')
})

it('resumes bounded discussion issues after a WP16 automatic decision without another reviewer turn', async () => {
  const f = await conclusion(true)
  const entry = f.request(2)
  expect(f.approvals.decision('room-a', entry.attentionId)).toBe('approve')
  expect(f.turns()).toHaveLength(10)
  f.reply('a', '按已批准范围继续核实')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(12))
  expect(
    f.events().findLast((event) => event.sourceRef?.kind === 'discussion_round')?.discussionIssues
  ).toEqual(['2'])
})
