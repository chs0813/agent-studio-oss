import { DECISION_MEMO_APPROVED_PREFIX } from '../../shared/studio-decision-memo'
import {
  DiscussionExtensionRequestSchema,
  renderDiscussionIssues,
  type DiscussionExtensionRecord
} from '../../shared/studio-discussion'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { discussionAgenda, DISCUSSION_STAGES } from './room-v2-discussion-plan'
import { roomConversationState } from './room-v2-room-halt'
import { currentRoomEventDeliveries } from './room-v2-current-deliveries'

function context(repository: RoomV2Repository, roomId: string, startId: string) {
  const state = roomConversationState(repository, roomId)
  const start = repository.getEventById(roomId, startId)
  if (
    !start ||
    state.stopped ||
    state.latestOperatorMessageId !== startId ||
    repository.getRoom(roomId)?.status !== 'active'
  ) {
    throw new Error('discussion_no_longer_current')
  }
  const events = repository.listEvents(roomId, {
    afterSequence: start.sequence - 1,
    limit: 500
  }).events
  if (events.length === 500) {
    throw new Error('discussion_event_limit')
  }
  return { start, events }
}

export function prepareDiscussionExtension(
  deps: {
    repository: RoomV2Repository
    reviewer: (id: string) => string | null
    maxRounds: number
    approvalHours: number
    now: Date
  },
  roomId: string,
  agentId: string,
  input: unknown
): DiscussionExtensionRecord {
  const request = DiscussionExtensionRequestSchema.parse(input)
  const { events } = context(deps.repository, roomId, request.startId)
  const latest = events.findLast(
    (event) =>
      event.sourceRef?.id === request.startId && DISCUSSION_STAGES.has(event.sourceRef.kind)
  )
  if (
    latest?.sourceRef?.kind !== 'discussion_summary' ||
    !latest.targetAgentIds?.includes(agentId) ||
    !deps.repository
      .listMembers(roomId)
      .some(
        (member) =>
          member.agentId === agentId && member.status === 'active' && member.role === 'moderator'
      )
  ) {
    throw new Error('discussion_extension_not_moderator_conclusion')
  }
  const reports = new Set(
    events
      .filter((event) => event.causationId === latest.id && event.actor.kind === 'agent')
      .map((event) => event.id)
  )
  if (
    events.some(
      (event) =>
        event.type === 'system' &&
        event.body?.startsWith(DECISION_MEMO_APPROVED_PREFIX) &&
        reports.has(event.body.slice(DECISION_MEMO_APPROVED_PREFIX.length))
    )
  ) {
    throw new Error('discussion_report_already_approved')
  }
  const baseRound = latest.discussionDecision?.round ?? 0
  const lastRound = events.findLast((event) => event.sourceRef?.kind === 'discussion_round')
  if (
    baseRound < 3 ||
    request.rounds > deps.maxRounds ||
    !request.issueIds.every((id) => lastRound?.discussionIssues?.includes(id))
  ) {
    throw new Error('discussion_extension_out_of_scope')
  }
  const previous = events.find(
    (event) =>
      event.discussionExtension?.startId === request.startId &&
      event.discussionExtension.baseRound === baseRound
  )?.discussionExtension
  if (previous) {
    if (
      JSON.stringify(previous.issueIds) !== JSON.stringify(request.issueIds) ||
      previous.rounds !== request.rounds
    ) {
      throw new Error('discussion_extension_already_requested')
    }
    return previous
  }
  return {
    ...request,
    baseRound,
    reviewerAgentId: deps.reviewer(agentId),
    expiresAt: new Date(deps.now.getTime() + deps.approvalHours * 3_600_000).toISOString()
  }
}

/** Durable decisions are replayable; no continuation starts while the moderator's original turn is active. */
export function readyDiscussionExtension(repository: RoomV2Repository, roomId: string) {
  const state = roomConversationState(repository, roomId)
  if (state.stopped || !state.latestOperatorMessageId) {
    return null
  }
  const { start, events } = context(repository, roomId, state.latestOperatorMessageId)
  const latest = events.findLast(
    (event) => event.sourceRef?.id === start.id && DISCUSSION_STAGES.has(event.sourceRef.kind)
  )
  if (latest?.sourceRef?.kind !== 'discussion_summary') {
    return null
  }
  const request = events.findLast(
    (event) =>
      event.discussionExtension?.startId === start.id &&
      event.discussionExtension.baseRound === latest.discussionDecision?.round
  )
  if (!request?.discussionExtension) {
    return null
  }
  const attention = repository
    .listAttentionItems(roomId)
    .find((item) => item.source.id === request.id)
  const decision = attention
    ? events.find(
        (event) =>
          event.causationId === request.id &&
          event.sourceRef?.kind === 'approval' &&
          (event.sourceRef.id === `approve:${attention.id}` ||
            event.sourceRef.id === `decline:${attention.id}`) &&
          (isWp16DiscussionDecision(request, event, attention.id) ||
            event.actor.kind === 'operator' ||
            (event.actor.kind === 'agent' &&
              event.actor.id === request.discussionExtension?.reviewerAgentId) ||
            (event.actor.kind === 'system' &&
              event.actor.id === 'studio:approval-timeout' &&
              event.sourceRef.id === `decline:${attention.id}` &&
              request.discussionExtension!.expiresAt <= event.createdAt))
      )
    : null
  if (
    !decision ||
    currentRoomEventDeliveries(repository.listDeliveries(latest.id)).some(
      (delivery) => !['completed', 'failed', 'cancelled'].includes(delivery.status)
    )
  ) {
    return null
  }
  const issues =
    discussionAgenda(events)?.filter((issue) =>
      request.discussionExtension!.issueIds.includes(issue.id)
    ) ?? []
  return {
    start,
    request,
    decision,
    approved: decision.sourceRef!.id.startsWith('approve:'),
    body: `仅讨论本次获批的未决事项，不重谈其他事项。\n${renderDiscussionIssues(issues)}`
  }
}

export type DiscussionContinuation = NonNullable<RoomV2Event['discussionContinuation']>

/** Only a decision emitted by WP16 for this exact discussion can replace its legacy reviewer. */
function isWp16DiscussionDecision(
  request: RoomV2Event,
  event: RoomV2Event,
  attentionId: string
): boolean {
  const record = event.approvalRecord
  if (
    record?.kind !== 'discussion' ||
    record.requestId !== request.id ||
    !record.decision ||
    event.sourceRef?.id !== `${record.decision}:${attentionId}`
  ) {
    return false
  }
  if (event.actor.kind === 'agent') {
    return (
      record.route.mode === 'superior' &&
      record.route.approverId === event.actor.id &&
      record.decidedBy === `agent:${event.actor.id}`
    )
  }
  if (event.actor.kind !== 'system') {
    return false
  }
  return (
    event.actor.id === 'studio:approval-policy' &&
    record.decidedBy === 'auto' &&
    ((record.route.mode === 'auto' && record.decision === 'approve') ||
      (record.route.mode === 'forbidden' && record.decision === 'decline'))
  )
}
