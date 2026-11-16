import type { RoomV2Event } from '../../shared/room-v2-types'
import { stable } from './room-v2-native-delivery-records'
import { decisionMemoRequest } from '../../shared/studio-decision-memo'
import type { DiscussionContinuation } from './room-v2-discussion-extensions'
import type { RoomDiscussionEndReason, DiscussionDependencies } from './room-v2-discussion-rounds'

export const ROOM_DISCUSSION_ENDED_PREFIX = 'room.discussion.ended:'

const BLOCK_REASONS: Readonly<Record<string, string>> = {
  discussion_message_limit:
    '已达到本次讨论的消息上限，加轮批准不会绕过该上限，请核对记录后另开议题。',
  discussion_agenda_invalid: '主持人的待决事项清单格式不完整，请核对原回复后重新发起。',
  discussion_review_invalid: '主持人未完整说明哪些事项需要继续讨论，请核对原回复。',
  discussion_moderator_missing: '请先指定主持人，再重新发起讨论。',
  discussion_context_too_large: '本次事项内容超出单条消息上限，请拆分议题后继续。',
  discussion_issue_limit: '待决事项超过 20 项，请拆分议题后继续。',
  discussion_event_limit: '本次讨论超过可核实的事件范围，请核对记录后另开议题。'
}

export class RoomDiscussionEvents {
  private readonly now: () => Date
  constructor(
    private readonly deps: DiscussionDependencies & { check: (event: RoomV2Event) => void }
  ) {
    this.now = deps.now ?? (() => new Date())
  }
  block(anchor: RoomV2Event, reason: string): void {
    const id = stable('room-discussion-attention', anchor.id)
    if (this.deps.repository.listAttentionItems(anchor.roomId).some((item) => item.id === id)) {
      return
    }
    const at = this.now().toISOString()
    const moderators = this.deps.repository
      .listMembers(anchor.roomId)
      .filter((member) => member.role === 'moderator' && member.status === 'active')
    const event = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: anchor.roomId,
      type: 'system',
      actor: anchor.actor,
      ...(moderators.length === 1 ? { subjectAgentId: moderators[0]!.agentId } : {}),
      correlationId: anchor.correlationId,
      causationId: anchor.id,
      body: `讨论需要处理：${BLOCK_REASONS[reason] ?? reason}`,
      createdAt: at
    }).event
    this.deps.repository.putAttentionItem({
      schemaVersion: 2,
      id,
      roomId: anchor.roomId,
      source: { kind: 'event', id: event.id },
      category: 'human_required',
      status: 'open',
      createdAt: at,
      updatedAt: at
    })
  }

  end(start: RoomV2Event, reason: RoomDiscussionEndReason, context = '', round = 1): void {
    const id = stable('room-discussion-end', `${start.id}:${round}`)
    if (this.deps.repository.getEventById(start.roomId, id)) {
      return
    }
    const ended = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: start.roomId,
      type: 'system',
      actor: start.actor,
      correlationId: start.correlationId,
      causationId: start.id,
      body: `${ROOM_DISCUSSION_ENDED_PREFIX}${reason}`,
      createdAt: this.now().toISOString()
    })
    if (!ended.replayed) {
      this.summarize(start, context, round)
    }
  }

  summarize(start: RoomV2Event, context: string, round: number, suffix = ''): void {
    const moderator = this.deps.repository
      .listMembers(start.roomId)
      .find((member) => member.status === 'active' && member.role === 'moderator')
    if (!moderator) {
      return
    }
    const id = stable('room-discussion-summary', `${start.id}:${round}:${suffix}`)
    if (this.deps.repository.getEventById(start.roomId, id)) {
      return
    }
    const body = [
      decisionMemoRequest(this.deps.departments?.() ?? []),
      context,
      round >= 3 && !suffix
        ? `若这些事项确需加轮，可先调用 studio_request_approval，category=discussion，discussion={startId: "${start.id}", issueIds: [未决事项编号], rounds: 1}，title 和 detail 写清理由。等待审批，不同时提交最终纪要；拒绝或超时后只汇报未决分歧。`
        : ''
    ]
      .filter(Boolean)
      .join('\n\n')
    if (body.length > 12_000) {
      this.block(start, 'discussion_context_too_large')
      return
    }
    const event = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: start.roomId,
      type: 'message',
      actor: start.actor,
      targetAgentIds: [moderator.agentId],
      intentHash: stable('room-discussion-summary-intent', id),
      correlationId: start.correlationId,
      causationId: start.id,
      body,
      sourceRef: { kind: 'discussion_summary', id: start.id },
      discussionDecision: {
        startId: start.id,
        reviewerAgentId: this.deps.reviewer?.(moderator.agentId) ?? null,
        ...(suffix ? { extensionApprovalId: suffix } : {}),
        round
      },
      createdAt: this.now().toISOString()
    })
    if (!event.replayed) {
      void this.deps.deliver(event.event, moderator.agentId).catch(() => undefined)
    }
  }

  open(
    start: RoomV2Event,
    kind: 'discussion_round' | 'discussion_agenda' | 'discussion_review',
    round: number,
    body: string,
    members: string[],
    issueIds?: string[],
    continuation?: DiscussionContinuation
  ): void {
    if (body.length > 12_000) {
      this.block(start, 'discussion_context_too_large')
      return
    }
    const id = stable(
      kind === 'discussion_round' ? 'room-discussion-round' : `room-${kind}`,
      `${start.id}:${round}`
    )
    if (this.deps.repository.getEventById(start.roomId, id)) {
      return
    }
    // Why the operator is the actor: a round is the operator's discussion continuing, under
    // the operator's own delivery and recovery rules; `sourceRef` marks it as Studio-opened.
    const event = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: start.roomId,
      type: 'message',
      actor: start.actor,
      targetAgentIds: members,
      intentHash: stable('room-discussion-round-intent', id),
      correlationId: start.correlationId,
      causationId: start.id,
      body,
      sourceRef: { kind, id: start.id },
      ...(issueIds ? { discussionIssues: issueIds } : {}),
      ...(continuation ? { discussionContinuation: continuation } : {}),
      createdAt: this.now().toISOString()
    }).event
    for (const member of members) {
      void this.deps
        .deliver(event, member)
        .catch(() => undefined)
        .finally(() => this.deps.check(event))
    }
  }
}
