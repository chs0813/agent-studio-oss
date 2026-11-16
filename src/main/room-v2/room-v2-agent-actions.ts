import {
  RoomV2AgentActionSchema,
  type RoomV2AgentCaller
} from '../../shared/room-v2-agent-action-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import { RoomV2AgentActionAuthority } from './room-v2-agent-action-authority'
import { deliveryRecord, stable, wakeRequest } from './room-v2-native-delivery-records'
import { ROOM_ANSWER_BATCH_WAIT_MS, answerBatchDecision } from './room-v2-answer-batching'
import { roomConversationState } from './room-v2-room-halt'

type Dependencies = {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  resolveCaller: (credential: unknown) => RoomV2AgentCaller | null
  deliver: (event: RoomV2Event, authorizeEffect?: () => void) => Promise<WakeReceipt>
  now?: () => Date
}

/** Main-process action facade. The authenticated transport owns credentials; Room owns facts. */
export class RoomV2AgentActions {
  readonly authority: RoomV2AgentActionAuthority
  private readonly now: () => Date
  private readonly pendingReplies = new Map<string, RoomV2Event>()
  private draining = false
  private drainRequested = false
  private closed = false
  private recheck: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date())
    this.authority = new RoomV2AgentActionAuthority(deps.repository, deps.kernel, this.now)
    // Only transactionally persisted, never-started follow-ups are eligible for restart recovery.
    for (const event of deps.repository.listPendingAgentResponses()) {
      this.acceptNativeReply(event)
    }
  }

  async execute(credential: unknown, input: unknown) {
    if (this.closed) {
      throw new Error('room_agent_action_closed')
    }
    const action = RoomV2AgentActionSchema.parse(input)
    const caller = this.authority.caller(this.deps.resolveCaller(credential), action.roomId)
    const id =
      action.action === 'a2a.reply_to_message'
        ? stable('room-a2a-response', action.replyToMessageId)
        : stable(
            'room-a2a-request',
            JSON.stringify([action.roomId, caller.agentId, action.idempotencyKey])
          )
    const intentHash = stable(
      'room-a2a-intent',
      JSON.stringify([
        caller.roomId,
        caller.agentId,
        caller.sessionRef,
        caller.membershipEpoch,
        action
      ])
    )
    const replay = this.deps.repository.getEventById(action.roomId, id)
    if (replay) {
      if (replay.intentHash !== intentHash) {
        throw new Error('room_event_idempotency_conflict')
      }
      this.authority.event(replay)
      return {
        event: replay,
        replayed: true,
        wake: this.deps.kernel.getWakeReceipt(wakeRequest(replay).wakeId)
      }
    }
    this.authority.caller(caller, action.roomId, action.seenSequence)
    let event: RoomV2Event
    if (action.action === 'a2a.send_message_to_agent') {
      if (action.targetAgentId === caller.agentId) {
        throw new Error('room_agent_action_self_target')
      }
      const member = this.authority.member(action.roomId, action.targetAgentId)
      const grant = this.authority.grant(action.roomId, action.grantId, caller.agentId)
      // Each operator message renews the allowance; Agent-only correlations cannot reset it.
      if (
        this.deps.repository.countAgentRequests(
          action.roomId,
          action.grantId,
          grant.constraints?.renewPerOperatorMessage === true
        ) >= (grant.constraints?.maxRoundTrips ?? 1)
      ) {
        throw new Error('room_agent_action_round_trip_limit')
      }
      event = this.deps.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: action.roomId,
        type: 'message',
        actor: { kind: 'agent', id: caller.agentId },
        subjectAgentId: action.targetAgentId,
        body: action.body,
        intentHash,
        correlationId: stable('room-a2a-correlation', id),
        agentExchange: {
          phase: 'request',
          requestId: id,
          grantId: grant.grantId,
          grantVersion: grant.versionHash,
          requesterId: caller.agentId,
          requesterEpoch: caller.membershipEpoch,
          responderId: action.targetAgentId,
          responderEpoch: member.membershipEpoch ?? 0
        },
        createdAt: this.now().toISOString()
      }).event
    } else {
      const request = this.deps.repository.getEventById(action.roomId, action.replyToMessageId)
      if (
        request?.agentExchange?.phase !== 'request' ||
        request.subjectAgentId !== caller.agentId ||
        request.sequence > action.seenSequence ||
        request.agentExchange.grantId !== action.grantId
      ) {
        throw new Error('room_agent_action_reply_conflict')
      }
      this.authority.event(request)
      event = this.deps.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: action.roomId,
        type: 'message',
        actor: { kind: 'agent', id: caller.agentId },
        subjectAgentId: request.actor.id,
        body: action.body,
        intentHash,
        correlationId: request.correlationId,
        causationId: request.id,
        replyToMessageId: request.id,
        agentExchange: { ...request.agentExchange, phase: 'response' },
        createdAt: this.now().toISOString()
      }).event
    }
    if (event.agentExchange?.phase === 'response') {
      this.acceptNativeReply(event)
      return { event, replayed: false, wake: null }
    }
    try {
      const wake = await this.deps.deliver(event, () => {
        this.authority.caller(this.deps.resolveCaller(credential), action.roomId)
      })
      return { event, replayed: false, wake }
    } catch (error) {
      if (!this.closed) {
        this.hold(event, 'room_agent_request_delivery_held')
      }
      throw error
    }
  }

  /** Called only for a reply committed by the existing native-delivery owner. */
  acceptNativeReply(event: RoomV2Event): void {
    if (
      this.closed ||
      event.agentExchange?.phase !== 'response' ||
      this.deps.repository.getRoom(event.roomId)?.idempotencyKey.startsWith('agent-direct-')
    ) {
      return
    }
    try {
      this.authority.event(event)
      const request = wakeRequest(event)
      if (this.deps.kernel.getWakeReceipt(request.wakeId) || this.pendingReplies.has(event.id)) {
        return
      }
      const persisted = this.deps.repository
        .listDeliveries(event.id)
        .find((entry) => entry.wakeId === request.wakeId)
      if (persisted && persisted.status !== 'pending') {
        return
      }
      if (this.pendingReplies.size >= 100) {
        throw new Error('room_agent_action_backpressure')
      }
      if (!persisted) {
        this.deps.repository.putDelivery(
          deliveryRecord(event, request, 'pending', this.now().toISOString())
        )
      }
      this.pendingReplies.set(event.id, event)
      this.onConversationIdle()
    } catch {
      this.hold(event, 'room_agent_reply_authorization_denied')
    }
  }

  onConversationIdle(): void {
    // Defer until native delivery has released its turn and committed the final wake receipt.
    this.drainRequested = true
    queueMicrotask(() => {
      void this.drain().catch(() => {
        console.error('[room-v2] agent reply queue failed', {
          code: 'room_agent_reply_queue_failed'
        })
      })
    })
  }

  close(): void {
    this.closed = true
    if (this.recheck) {
      clearTimeout(this.recheck)
    }
    this.pendingReplies.clear()
  }

  private async drain(): Promise<void> {
    if (this.closed || this.draining) {
      return
    }
    this.draining = true
    this.drainRequested = false
    try {
      for (const [id, event] of this.pendingReplies) {
        if (this.closed) {
          break
        }
        try {
          this.authority.event(event)
          const request = wakeRequest(event)
          if (Date.parse(request.expiresAt) <= this.now().getTime()) {
            throw new Error('room_agent_reply_expired')
          }
          if (
            this.deps.kernel
              .listReconciliationWakes()
              .some(
                (wake) =>
                  wake.targetAgentId === request.targetAgentId &&
                  wake.conversationKey === request.conversationKey
              )
          ) {
            continue
          }
          // Stop holds answers going back to their askers until the operator writes again.
          if (roomConversationState(this.deps.repository, event.roomId).stopped) {
            this.pendingReplies.delete(id)
            this.deps.repository.putDelivery(
              deliveryRecord(event, request, 'cancelled', this.now().toISOString(), 'room_stopped')
            )
            continue
          }
          const batch = answerBatchDecision(
            this.deps.repository,
            event,
            new Set(this.pendingReplies.keys()),
            this.now().getTime()
          )
          if (batch === 'wait') {
            this.recheckLater()
            continue
          }
          this.pendingReplies.delete(id)
          if (batch === 'fold') {
            this.deps.repository.putDelivery(
              deliveryRecord(
                event,
                request,
                'completed',
                this.now().toISOString(),
                'room_answers_batched'
              )
            )
            continue
          }
          await this.deps.deliver(event)
        } catch {
          this.pendingReplies.delete(id)
          if (!this.closed) {
            this.hold(event, 'room_agent_reply_delivery_held')
          }
        }
      }
    } finally {
      this.draining = false
      // An idle event can arrive while a different reply's send is still awaiting its receipt.
      if (this.drainRequested && !this.closed) {
        this.onConversationIdle()
      }
    }
  }

  /** Answers waiting for the rest of their batch go back once the wait runs out. */
  private recheckLater(): void {
    if (this.recheck || this.closed) {
      return
    }
    this.recheck = setTimeout(() => {
      this.recheck = null
      this.onConversationIdle()
    }, ROOM_ANSWER_BATCH_WAIT_MS)
    this.recheck.unref?.()
  }

  private hold(event: RoomV2Event, reason: string): void {
    const request = wakeRequest(event)
    const current = this.deps.repository
      .listDeliveries(event.id)
      .find((entry) => entry.wakeId === request.wakeId)
    // Permission changes stop future effects; they cannot rewrite an existing native outcome.
    if (current && current.status !== 'pending' && current.status !== 'held') {
      return
    }
    this.deps.repository.putDelivery(
      deliveryRecord(event, request, 'held', this.now().toISOString(), reason)
    )
  }
}
