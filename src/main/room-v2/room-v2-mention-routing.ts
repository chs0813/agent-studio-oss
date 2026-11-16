import { discussionContext } from './room-v2-discussion-context'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import { isRoomPassReply, resolveRoomMentions } from '../../shared/room-v2-mention-text'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2AgentActionAuthority } from './room-v2-agent-action-authority'
import { deliveryRecord, stable, wakeRequest } from './room-v2-native-delivery-records'
import type { RoomV2Repository } from './room-v2-repository'
import {
  ROOM_CONTEXT_MESSAGE_LIMIT,
  ROOM_CONTEXT_TEXT_LIMIT,
  type RoomAgentNameResolver,
  type RoomTurnContext
} from './room-v2-native-turn-text'
import { roomConversationState } from './room-v2-room-halt'
import {
  openMentionGrantRequest,
  openMentionPermissionRequest,
  isPermissionMentionApproved
} from './room-v2-mention-grant-requests'

const ROOM_MENTION_ALL = 'room:mention-all'
const UNSEEN_SCAN_LIMIT = 200

type Dependencies = {
  requiresPermissionReceipt?: (reply: RoomV2Event) => boolean
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  describeAgent: RoomAgentNameResolver
  deliver: (event: RoomV2Event) => Promise<WakeReceipt>
  now?: () => Date
}

/**
 * Members ask each other by writing `@name` in a Room reply: one rule for every agent system,
 * with no tool support needed. A committed reply that names other active members becomes one
 * Agent request per named member, under the replying member's existing Room grant and its
 * round-trip limit; the answer returns to the asker through the existing exchange path.
 */
export class RoomV2MentionRouting {
  private readonly authority: RoomV2AgentActionAuthority
  private readonly now: () => Date
  /** Requests whose member is still in a Room turn; a busy member would refuse a second wake. */
  private readonly waiting = new Map<string, RoomV2Event>()

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date())
    this.authority = new RoomV2AgentActionAuthority(deps.repository, deps.kernel, this.now)
  }

  /** What `agentId` is told around `event`: whom it may @ and the messages it has not seen. */
  turnContext(event: RoomV2Event, agentId: string): RoomTurnContext {
    const unseen =
      discussionContext(this.deps.repository, event, this.deps.describeAgent) ??
      this.unseen(event, agentId)
    // Discussion mode delivers every message to everyone, so there is nobody to @.
    if (this.deps.repository.getRoom(event.roomId)?.mode === 'discussion') {
      const others = this.candidates(event.roomId, agentId).map((candidate) => candidate.name)
      return { names: [], mentionAll: false, unseen, discussionMembers: others }
    }
    if (!this.grantFor(event.roomId, agentId)) {
      return { names: [], mentionAll: false, unseen }
    }
    const candidates = this.candidates(event.roomId, agentId)
    // Members the operator addressed in the same message are answering it themselves.
    const alsoAsked =
      event.actor.kind === 'operator' && event.targetAgentIds
        ? candidates
            .filter((candidate) => event.targetAgentIds!.includes(candidate.agentId))
            .map((candidate) => candidate.name)
        : []
    return {
      names: candidates.map((candidate) => candidate.name),
      mentionAll: this.mentionAllAllowed(event.roomId),
      unseen,
      ...(alsoAsked.length ? { alsoAsked } : {})
    }
  }

  /**
   * Room messages from others since the recipient's last delivered turn, before `event`.
   * A member only sees what is delivered to it; without these it answers blind to the rest of
   * the conversation. Bounded so a long-idle member is not handed the whole history.
   */
  private unseen(event: RoomV2Event, agentId: string): string[] {
    const binding = this.deps.repository.getConversationBinding(event.roomId, agentId, event)
    const after = binding?.lastDeliveredSequence ?? 0
    if (event.sequence - after <= 1) {
      return []
    }
    const page = this.deps.repository.listEvents(event.roomId, {
      afterSequence: Math.max(after, event.sequence - UNSEEN_SCAN_LIMIT),
      beforeSequence: event.sequence
    })
    const shown = new Map<string, RoomV2Event>()
    const lines: string[] = []
    // The page is read backwards from `event`; its older end can reach before `after`.
    for (const entry of page.events.filter((candidate) => candidate.sequence > after)) {
      const cause = entry.causationId ? shown.get(entry.causationId) : undefined
      shown.set(entry.id, entry)
      if (
        entry.type !== 'message' ||
        !entry.body?.trim() ||
        (entry.actor.kind === 'agent' && entry.actor.id === agentId) ||
        // A mention request repeats the reply it came from.
        (entry.agentExchange?.phase === 'request' && cause?.body === entry.body)
      ) {
        continue
      }
      const name =
        entry.actor.kind === 'agent'
          ? (this.deps.describeAgent(entry.actor.id) ?? entry.actor.id)
          : '你的用户'
      const text = isRoomPassReply(entry.body) ? '（已收到，无需回应）' : entry.body.trim()
      lines.push(
        `${name}：${text.length > ROOM_CONTEXT_TEXT_LIMIT ? `${text.slice(0, ROOM_CONTEXT_TEXT_LIMIT)}…` : text}`
      )
    }
    return lines.slice(-ROOM_CONTEXT_MESSAGE_LIMIT)
  }

  route(reply: RoomV2Event): void {
    if (
      reply.actor.kind !== 'agent' ||
      reply.type !== 'message' ||
      !reply.body?.trim() ||
      isRoomPassReply(reply.body)
    ) {
      return
    }
    const roomId = reply.roomId
    // Discussion rounds already reach everyone; Stop holds every @ until the operator writes again.
    if (
      this.deps.repository.getRoom(roomId)?.mode === 'discussion' ||
      roomConversationState(this.deps.repository, roomId).stopped
    ) {
      return
    }
    const requesterId = reply.actor.id
    const question = reply.causationId
      ? this.deps.repository.getEventById(roomId, reply.causationId)
      : null
    // An answer already returns to its asker; naming the asker again must not ask twice.
    const answered =
      reply.agentExchange?.phase === 'response'
        ? reply.agentExchange.requesterId
        : question?.actor.kind === 'agent'
          ? question.actor.id
          : null
    const candidates = this.candidates(roomId, requesterId)
    // `@所有人` asks every other member, in member order, when this Room allows it.
    const everyone =
      this.mentionAllAllowed(roomId) &&
      resolveRoomMentions(reply.body, [{ agentId: ROOM_MENTION_ALL, name: '所有人' }]).length > 0
    const targets = (
      everyone
        ? candidates.map((candidate) => candidate.agentId)
        : resolveRoomMentions(reply.body, candidates)
    ).filter((target) => target !== answered && !this.stillAnswering(reply, target))
    if (targets.length === 0) {
      return
    }
    const permission =
      reply.permissionReceipt?.mentionAll ??
      (this.deps.requiresPermissionReceipt?.(reply) ? 'unverifiable' : 'legacy')
    if (everyone && (permission === 'deny' || permission === 'unverifiable')) {
      openMentionPermissionRequest(this.deps.repository, reply, this.now().toISOString(), true)
      return
    }
    const grant = this.grantFor(roomId, requesterId)
    if (!grant) {
      // Why: a dropped @ looked to the operator like the member was ignored; ask them instead.
      openMentionGrantRequest(this.deps.repository, reply, this.now().toISOString())
      return
    }
    if (
      everyone &&
      permission === 'approval' &&
      !isPermissionMentionApproved(this.deps.repository, reply)
    ) {
      openMentionPermissionRequest(this.deps.repository, reply, this.now().toISOString())
      return
    }
    const requester = this.authority.member(roomId, requesterId)
    for (const target of targets) {
      const id = stable('room-a2a-mention', JSON.stringify([reply.id, target]))
      if (this.deps.repository.getEventById(roomId, id)) {
        continue
      }
      if (
        this.deps.repository.countAgentRequests(
          roomId,
          grant.grantId,
          grant.constraints?.renewPerOperatorMessage === true
        ) >= (grant.constraints?.maxRoundTrips ?? 1)
      ) {
        // An exhausted grant is asked about like a missing one; approving replaces it.
        openMentionGrantRequest(this.deps.repository, reply, this.now().toISOString())
        return
      }
      const responder = this.authority.member(roomId, target)
      const event = this.deps.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId,
        type: 'message',
        actor: { kind: 'agent', id: requesterId },
        subjectAgentId: target,
        body: reply.body,
        intentHash: stable('room-a2a-mention-intent', JSON.stringify([reply.id, target])),
        correlationId: stable('room-a2a-correlation', id),
        causationId: reply.id,
        agentExchange: {
          phase: 'request',
          requestId: id,
          grantId: grant.grantId,
          grantVersion: grant.versionHash,
          requesterId,
          requesterEpoch: requester.membershipEpoch ?? 0,
          responderId: target,
          responderEpoch: responder.membershipEpoch ?? 0
        },
        createdAt: this.now().toISOString()
      }).event
      this.send(event)
    }
  }

  /** A member's Room turn ended: send the requests that were waiting for it. */
  onConversationIdle(): void {
    for (const [id, event] of this.waiting) {
      if (roomConversationState(this.deps.repository, event.roomId).stopped) {
        this.waiting.delete(id)
        continue
      }
      if (!this.busy(event)) {
        this.waiting.delete(id)
        this.send(event)
      }
    }
  }

  private send(event: RoomV2Event): void {
    if (this.busy(event)) {
      this.waiting.set(event.id, event)
      return
    }
    void this.deps.deliver(event).catch(() => this.hold(event))
  }

  private busy(event: RoomV2Event): boolean {
    const request = wakeRequest(event)
    // An unknown outcome also holds the member, but only the operator's review releases it;
    // waiting would hide the request, so it is sent and shown as undelivered instead.
    return this.deps.kernel
      .listReconciliationWakes()
      .some(
        (wake) =>
          wake.targetAgentId === request.targetAgentId &&
          wake.conversationKey === request.conversationKey &&
          this.deps.kernel.getWakeReceipt(wake.wakeId)?.state !== 'unknown'
      )
  }

  /**
   * Whether the operator's message this reply answers also went to `target`, which has not
   * answered it yet. Asking it again would put the same question to it twice.
   */
  private stillAnswering(reply: RoomV2Event, target: string): boolean {
    const cause = reply.causationId
      ? this.deps.repository.getEventById(reply.roomId, reply.causationId)
      : null
    if (cause?.actor.kind !== 'operator' || !cause.targetAgentIds?.includes(target)) {
      return false
    }
    return !this.deps.repository
      .listEvents(reply.roomId, { afterSequence: cause.sequence, limit: 200 })
      .events.some(
        (event) =>
          event.actor.kind === 'agent' &&
          event.actor.id === target &&
          event.causationId === cause.id
      )
  }

  private mentionAllAllowed(roomId: string): boolean {
    return this.deps.repository.getRoom(roomId)?.allowAgentMentionAll === true
  }

  private candidates(roomId: string, agentId: string) {
    return this.deps.repository.listMembers(roomId).flatMap((member) => {
      const name =
        member.agentId !== agentId && member.status === 'active'
          ? this.deps.describeAgent(member.agentId)?.trim()
          : null
      return name ? [{ agentId: member.agentId, name }] : []
    })
  }

  private grantFor(roomId: string, agentId: string) {
    for (const grant of this.deps.kernel.listGrants({ kind: 'room', id: roomId }, agentId)) {
      try {
        return this.authority.grant(roomId, grant.grantId, agentId)
      } catch {
        // Expired, revoked or out-of-scope grants are skipped; the next one may still apply.
      }
    }
    return null
  }

  private hold(event: RoomV2Event): void {
    const request = wakeRequest(event)
    const current = this.deps.repository
      .listDeliveries(event.id)
      .find((entry) => entry.wakeId === request.wakeId)
    if (current && current.status !== 'pending' && current.status !== 'held') {
      return
    }
    this.deps.repository.putDelivery(
      deliveryRecord(event, request, 'held', this.now().toISOString(), 'room_mention_delivery_held')
    )
  }
}
