import { RoomDiscussionEvents } from './room-v2-discussion-events'
import { readyDiscussionExtension } from './room-v2-discussion-extensions'
import { DISCUSSION_STAGES, discussionReplies, planDiscussionNext } from './room-v2-discussion-plan'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import { isRoomPassReply } from '../../shared/room-v2-mention-text'
import { roomMessageTargetIds } from '../../shared/room-v2-message-targets'
import { roomModeLimits, type RoomModeDefaults } from '../../shared/room-v2-mode-defaults'
import { RoomV2EventSchema, type RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from './room-v2-repository'
import { roomConversationState } from './room-v2-room-halt'
import { currentRoomEventDeliveries } from './room-v2-current-deliveries'

export { ROOM_DISCUSSION_ENDED_PREFIX } from './room-v2-discussion-events'
export type RoomDiscussionEndReason =
  | 'all_passed'
  | 'max_rounds'
  | 'max_messages'
  | 'positions_collected'

const SETTLED = new Set(['completed', 'failed', 'cancelled'])
const SCAN = 500

export type DiscussionDependencies = {
  repository: RoomV2Repository
  deliver: (event: RoomV2Event, targetAgentId: string) => Promise<WakeReceipt>
  defaults: () => RoomModeDefaults
  /** Department names the moderator may hand work to; absent means none are known. */
  departments?: () => readonly string[]
  reviewer?: (moderatorId: string) => string | null
  now?: () => Date
}

/** Runs independent suggestions, an explicit agenda, positions, and approved scoped continuations. */
export class RoomV2DiscussionRounds {
  private readonly events: RoomDiscussionEvents

  constructor(private readonly deps: DiscussionDependencies) {
    this.events = new RoomDiscussionEvents({ ...deps, check: (event) => this.check(event) })
  }

  /** A member delivery that fails also settles its round, so the round never waits on it. */
  afterDelivery(input: unknown, delivery: Promise<unknown>): void {
    const settled = () => {
      const event = RoomV2EventSchema.safeParse(input)
      if (event.success) {
        this.check(event.data)
      }
    }
    void delivery.then(settled, settled)
  }

  /** Called after a reply commits or a delivery settles; a no-op unless it completes a round. */
  check(event: RoomV2Event): void {
    try {
      this.reconcileExtensions(event.roomId)
      this.advance(event)
    } catch {
      console.error('[room-v2] discussion round failed', { code: 'room_discussion_round_failed' })
    }
  }

  private advance(event: RoomV2Event): void {
    const repository = this.deps.repository
    const anchor =
      event.actor.kind === 'agent' && event.causationId
        ? repository.getEventById(event.roomId, event.causationId)
        : event
    const room = repository.getRoom(event.roomId)
    if (
      !anchor ||
      anchor.type !== 'message' ||
      anchor.actor.kind !== 'operator' ||
      room?.mode !== 'discussion' ||
      room.status !== 'active'
    ) {
      return
    }
    const startId =
      anchor.sourceRef && DISCUSSION_STAGES.has(anchor.sourceRef.kind)
        ? anchor.sourceRef.id
        : anchor.id
    const state = roomConversationState(repository, room.id)
    // A newer operator message starts its own discussion; Stop ends this one.
    if (state.latestOperatorMessageId !== startId || state.stopped) {
      return
    }
    const start = repository.getEventById(room.id, startId)
    if (!start) {
      return
    }
    const events = repository.listEvents(room.id, {
      afterSequence: start.sequence - 1,
      limit: SCAN
    }).events
    const stages = events.filter(
      (entry) =>
        entry.id === startId ||
        (entry.sourceRef?.id === startId && DISCUSSION_STAGES.has(entry.sourceRef.kind))
    )
    if (stages.at(-1)?.id !== anchor.id || anchor.sourceRef?.kind === 'discussion_summary') {
      return
    }
    if (events.length >= SCAN) {
      this.events.block(anchor, 'discussion_event_limit')
      return
    }
    const replies = discussionReplies(events, anchor)
    const deliveries = currentRoomEventDeliveries(repository.listDeliveries(anchor.id))
    const complete = roomMessageTargetIds(anchor).every(
      (target) =>
        replies.some((reply) => reply.actor.id === target) ||
        deliveries.some((delivery) => delivery.agentId === target && SETTLED.has(delivery.status))
    )
    if (!complete) {
      return
    }
    const limits = roomModeLimits(room, this.deps.defaults())
    const spoken = stages
      .flatMap((stage) => discussionReplies(events, stage))
      .filter((reply) => !isRoomPassReply(reply.body)).length
    if (spoken >= limits.discussionMaxMessages) {
      this.events.end(
        start,
        'max_messages',
        '',
        stages.filter((entry) => entry.sourceRef?.kind === 'discussion_round').length + 1
      )
      return
    }
    const currentRound =
      stages.filter((entry) => entry.sourceRef?.kind === 'discussion_round').length + 1
    if (
      anchor.discussionContinuation &&
      currentRound < anchor.discussionContinuation.throughRound
    ) {
      this.events.open(
        start,
        'discussion_round',
        currentRound + 1,
        `讨论第 ${currentRound + 1} 轮（已批准加轮）\n${anchor.body?.split('\n').slice(1).join('\n') ?? ''}`,
        roomMessageTargetIds(anchor),
        anchor.discussionIssues,
        anchor.discussionContinuation
      )
      return
    }
    const next = planDiscussionNext(events, anchor, limits.discussionMaxRounds)
    if (next.kind === 'blocked') {
      this.events.block(anchor, next.reason)
      return
    }
    if (next.kind === 'summary') {
      this.events.end(
        start,
        next.reason === 'max_rounds' ? 'max_rounds' : 'positions_collected',
        next.body,
        currentRound
      )
      return
    }
    const round = next.kind === 'discussion_round' ? next.round : 0
    const body = round
      ? `讨论第 ${round}/${limits.discussionMaxRounds} 轮\n${next.body}`
      : next.body
    const targets =
      next.kind === 'discussion_round'
        ? repository
            .listMembers(room.id)
            .filter((member) => member.status === 'active')
            .map((member) => member.agentId)
            .sort()
        : repository
            .listMembers(room.id)
            .filter((member) => member.status === 'active' && member.role === 'moderator')
            .map((member) => member.agentId)
    if (!targets.length) {
      this.events.block(anchor, 'discussion_moderator_missing')
      return
    }
    this.events.open(
      start,
      next.kind,
      round,
      body,
      targets,
      next.kind === 'discussion_round' ? next.issueIds : undefined
    )
  }

  reconcileExtensions(roomId: string): void {
    const ready = readyDiscussionExtension(this.deps.repository, roomId)
    if (!ready) {
      return
    }
    const extension = ready.request.discussionExtension!
    if (ready.approved) {
      const room = this.deps.repository.getRoom(roomId)
      if (!room) {
        return
      }
      const entries = this.deps.repository.listEvents(roomId, {
        afterSequence: ready.start.sequence - 1,
        limit: SCAN
      }).events
      const spoken = entries.filter(
        (entry) =>
          entry.actor.kind === 'agent' && entry.type === 'message' && !isRoomPassReply(entry.body)
      ).length
      if (spoken >= roomModeLimits(room, this.deps.defaults()).discussionMaxMessages) {
        this.events.block(ready.request, 'discussion_message_limit')
        return
      }
      const members = this.deps.repository
        .listMembers(roomId)
        .filter((member) => member.status === 'active')
        .map((member) => member.agentId)
      this.events.open(
        ready.start,
        'discussion_round',
        extension.baseRound + 1,
        `讨论第 ${extension.baseRound + 1} 轮（已批准加轮）\n${ready.body}`,
        members,
        extension.issueIds,
        { throughRound: extension.baseRound + extension.rounds, approvalEventId: ready.decision.id }
      )
    } else {
      this.events.summarize(
        ready.start,
        `加轮申请被拒绝或超时。将这些事项作为未决分歧提交上一级，不再申请本轮加轮。\n${ready.body}`,
        extension.baseRound,
        ready.decision.id
      )
    }
  }
}
