import { withDiscussionSupplements } from '../../shared/studio-discussion'
import { supersedesDiscussionSummary } from '../../shared/studio-discussion'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import {
  discussionAgendaRequest,
  discussionPositions,
  parseDiscussionAgenda,
  parseDiscussionReview,
  renderDiscussionIssues,
  renderDiscussionPositions,
  type DiscussionIssue
} from '../../shared/studio-discussion'

export const DISCUSSION_STAGES = new Set([
  'discussion_round',
  'discussion_agenda',
  'discussion_review',
  'discussion_summary'
])
export type DiscussionNext =
  | { kind: 'discussion_agenda' | 'discussion_review'; body: string }
  | { kind: 'discussion_round'; round: number; body: string; issueIds: string[] }
  | { kind: 'summary'; reason: string; body: string }
  | { kind: 'blocked'; reason: string }

export function discussionReplies(events: readonly RoomV2Event[], request: RoomV2Event) {
  return events.filter(
    (event) =>
      event.type === 'message' &&
      event.actor.kind === 'agent' &&
      !event.agentExchange &&
      event.causationId === request.id &&
      roomMessageTargetIds(request).includes(event.actor.id)
  )
}

export function discussionAgenda(events: readonly RoomV2Event[]): DiscussionIssue[] | null {
  const request = events.find((event) => event.sourceRef?.kind === 'discussion_agenda')
  const issues = request
    ? parseDiscussionAgenda(discussionReplies(events, request).at(-1)?.body)
    : null
  const second = events.find((event) => event.sourceRef?.kind === 'discussion_round')
  return issues
    ? withDiscussionSupplements(issues, second ? discussionReplies(events, second) : [])
    : null
}

function positions(events: readonly RoomV2Event[], issues: readonly DiscussionIssue[]) {
  const second = events.find((event) => event.sourceRef?.kind === 'discussion_round')
  if (!second) {
    return []
  }
  const replies = discussionReplies(events, second)
  return discussionPositions(
    issues,
    roomMessageTargetIds(second).map((agentId) => ({
      agentId,
      body: replies.findLast((reply) => reply.actor.id === agentId)?.body
    }))
  )
}

export function discussionReportContext(events: readonly RoomV2Event[]): string {
  const issues = discussionAgenda(events)
  return issues
    ? [
        renderDiscussionIssues(issues),
        renderDiscussionPositions(positions(events, issues)),
        '逐项列出推荐、异议者及理由、未表态成员和留给上一级决定的事项；主持人不得代替上一级裁决异议。'
      ].join('\n\n')
    : ''
}

/** Only explicit member requests enter host review; ordinary objections go directly into the report. */
export function planDiscussionNext(
  events: readonly RoomV2Event[],
  anchor: RoomV2Event,
  maxRounds: number
): DiscussionNext {
  const rounds = events.filter((event) => event.sourceRef?.kind === 'discussion_round')
  const stage = anchor.sourceRef?.kind
  if (
    stage !== 'discussion_agenda' &&
    stage !== 'discussion_review' &&
    stage !== 'discussion_round'
  ) {
    return maxRounds < 2
      ? { kind: 'summary', reason: 'max_rounds', body: '' }
      : { kind: 'discussion_agenda', body: discussionAgendaRequest() }
  }
  const issues = discussionAgenda(events)
  if (issues && issues.length > 20) {
    return { kind: 'blocked', reason: 'discussion_issue_limit' }
  }
  if (!issues) {
    return { kind: 'blocked', reason: 'discussion_agenda_invalid' }
  }
  if (stage === 'discussion_agenda') {
    return {
      kind: 'discussion_round',
      round: 2,
      issueIds: issues.map((item) => item.id),
      body: [
        renderDiscussionIssues(issues),
        '请逐项表态：【事项1：同意】、【事项1：异议】理由、或【事项1：需继续讨论】为什么现在定不下来。',
        '(pass) 表示全部同意推荐；缺失表态按同意推荐处理，并在报告注明未表态。可补充遗漏事项。'
      ].join('\n\n')
    }
  }
  const stances = positions(events, issues)
  const requested = [
    ...new Set(stances.filter((item) => item.position === 'continue').map((item) => item.issueId))
  ]
  if (stage === 'discussion_round') {
    if (rounds.length > 1 || maxRounds < 3) {
      return { kind: 'summary', reason: 'max_rounds', body: discussionReportContext(events) }
    }
    if (!requested.length) {
      return {
        kind: 'summary',
        reason: 'positions_collected',
        body: discussionReportContext(events)
      }
    }
    return {
      kind: 'discussion_review',
      body: [
        '以下事项有成员要求继续讨论。请作为主持人逐项判断是否成立；不成立的仍按普通异议列入报告。',
        renderDiscussionIssues(issues.filter((item) => requested.includes(item.id))),
        renderDiscussionPositions(stances.filter((item) => requested.includes(item.issueId))),
        '附 ```studio-discussion-review JSON 代码块，必须覆盖每个上述事项，不添加其他事项：',
        '{"decisions":[{"issueId":"1","continue":true,"reason":"成立或不成立的理由"}]}'
      ].join('\n\n')
    }
  }
  const reviewed = parseDiscussionReview(discussionReplies(events, anchor).at(-1)?.body, requested)
  if (!reviewed) {
    return { kind: 'blocked', reason: 'discussion_review_invalid' }
  }
  const accepted = reviewed.filter((item) => item.continue).map((item) => item.issueId)
  return accepted.length
    ? {
        kind: 'discussion_round',
        round: 3,
        issueIds: accepted,
        body: [
          '仅讨论下列仍需讨论的事项，不重谈其他事项。给出证据、可行结论或仍未解决的原因。',
          renderDiscussionIssues(issues.filter((item) => accepted.includes(item.id))),
          renderDiscussionPositions(stances.filter((item) => accepted.includes(item.issueId)))
        ].join('\n\n')
      }
    : { kind: 'summary', reason: 'positions_collected', body: discussionReportContext(events) }
}

export function discussionSummarySuperseded(
  repository: RoomV2Repository,
  request: RoomV2Event
): boolean {
  const decision = request.discussionDecision
  if (!decision) {
    return false
  }
  const after = repository.listEvents(request.roomId, {
    afterSequence: request.sequence,
    limit: 500
  }).events
  return after.length === 500 || after.some((event) => supersedesDiscussionSummary(request, event))
}
