import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'

export class RoomV2AgentActionAuthority {
  constructor(
    private readonly repository: RoomV2Repository,
    private readonly kernel: CollaborationKernelRepository,
    private readonly now: () => Date
  ) {}

  member(roomId: string, agentId: string, epoch?: number) {
    const member = this.repository.listMembers(roomId).find((entry) => entry.agentId === agentId)
    if (
      this.repository.getRoom(roomId)?.status !== 'active' ||
      member?.status !== 'active' ||
      (epoch !== undefined && (member.membershipEpoch ?? 0) !== epoch)
    ) {
      throw new Error('room_agent_action_membership_revoked')
    }
    return member
  }

  caller(caller: RoomV2AgentCaller | null, roomId: string, seenSequence?: number) {
    if (!caller || caller.roomId !== roomId) {
      throw new Error('room_agent_action_caller_denied')
    }
    this.member(roomId, caller.agentId, caller.membershipEpoch)
    const binding = this.repository.getConversationBindingForSession(caller)
    if (
      binding?.status !== 'active' ||
      binding.sessionRef !== caller.sessionRef ||
      (binding.membershipEpoch ?? 0) !== caller.membershipEpoch
    ) {
      throw new Error('room_agent_action_session_conflict')
    }
    // An action may run during a delivered turn, before the completion watermark advances.
    let delivered = binding.lastDeliveredSequence
    for (const request of this.kernel.listReconciliationWakes()) {
      if (
        request.completionOwner !== 'room_v2' ||
        request.targetAgentId !== caller.agentId ||
        request.correlation.scope.id !== roomId
      ) {
        continue
      }
      const receipt = this.kernel.getWakeReceipt(request.wakeId)
      if (receipt?.state !== 'running' || receipt.executionRef?.sessionId !== caller.sessionRef) {
        continue
      }
      const event = this.repository.getEventById(roomId, request.correlation.causationId ?? '')
      if (event) {
        delivered = Math.max(delivered, event.sequence)
      }
    }
    if (seenSequence !== undefined && seenSequence !== delivered) {
      throw new Error('room_agent_action_context_stale')
    }
    return caller
  }

  grant(roomId: string, grantId: string, requesterId: string, version?: string) {
    for (const action of ['room.post', 'room.wake'] as const) {
      const decision = this.kernel.authorizeGrant({
        grantId,
        subjectAgentId: requesterId,
        scope: { kind: 'room', id: roomId },
        action,
        at: this.now().toISOString()
      })
      if (!decision.allowed) {
        throw new Error(`room_agent_action_${decision.reason}`)
      }
    }
    const grant = this.kernel.getGrant(grantId)!
    if (version !== undefined && grant.versionHash !== version) {
      throw new Error('room_agent_action_grant_changed')
    }
    return grant
  }

  /**
   * An exchange that was authorized when sent and is re-checked while it runs. Why: issuing a member a new grant
   * revokes its previous one, and that used to discard every answer still in flight under the
   * old grant and pause the responder's conversation. A rotation is not a withdrawal: while the
   * requester still holds an active grant for the same Room actions, the in-flight reply lands.
   */
  private continuingGrant(roomId: string, grantId: string, requesterId: string, version?: string) {
    try {
      return this.grant(roomId, grantId, requesterId, version)
    } catch (error) {
      const original = this.kernel.getGrant(grantId)
      const rotated =
        original?.status === 'revoked' &&
        (version === undefined || original.versionHash === version) &&
        this.kernel.listGrants({ kind: 'room', id: roomId }, requesterId).some(
          (grant) =>
            grant.grantId !== grantId &&
            grant.status === 'active' &&
            (['room.post', 'room.wake'] as const).every(
              (action) =>
                this.kernel.authorizeGrant({
                  grantId: grant.grantId,
                  subjectAgentId: requesterId,
                  scope: { kind: 'room', id: roomId },
                  action,
                  at: this.now().toISOString()
                }).allowed
            )
        )
      if (!rotated) {
        throw error
      }
      return original
    }
  }

  event(event: RoomV2Event): void {
    const exchange = event.agentExchange
    if (!exchange || event.actor.kind !== 'agent') {
      throw new Error('room_agent_action_untrusted_event')
    }
    this.continuingGrant(
      event.roomId,
      exchange.grantId,
      exchange.requesterId,
      exchange.grantVersion
    )
    this.member(event.roomId, exchange.requesterId, exchange.requesterEpoch)
    this.member(event.roomId, exchange.responderId, exchange.responderEpoch)
    // A valid grant does not keep an interrupted or revoked originating session alive.
    const requesterBinding = this.repository.getConversationBinding(
      event.roomId,
      exchange.requesterId,
      event
    )
    if (
      requesterBinding?.status !== 'active' ||
      (requesterBinding.membershipEpoch ?? 0) !== exchange.requesterEpoch
    ) {
      throw new Error('room_agent_action_requester_binding_revoked')
    }
    if (exchange.requesterId === exchange.responderId) {
      throw new Error('room_agent_action_self_target')
    }
    if (exchange.phase === 'request') {
      if (
        event.id !== exchange.requestId ||
        event.actor.id !== exchange.requesterId ||
        event.subjectAgentId !== exchange.responderId
      ) {
        throw new Error('room_agent_action_identity_conflict')
      }
      return
    }
    const request = this.repository.getEventById(event.roomId, exchange.requestId)
    if (
      !request?.agentExchange ||
      request.agentExchange.phase !== 'request' ||
      JSON.stringify({ ...exchange, phase: 'request' }) !== JSON.stringify(request.agentExchange) ||
      event.actor.id !== exchange.responderId ||
      event.subjectAgentId !== exchange.requesterId ||
      event.replyToMessageId !== request.id ||
      event.causationId !== request.id ||
      event.correlationId !== request.correlationId
    ) {
      throw new Error('room_agent_action_reply_conflict')
    }
  }
}
