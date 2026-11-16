import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import type { RoomV2AgentActions } from './room-v2-agent-actions'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { roomToolInputs } from './room-v2-agent-tool-contract'

export function readRoomAgentToolContext(input: {
  tickets?: Pick<StudioTicketService, 'list'> | null
  roomId: string
  agentId: string
  request: NativeSessionToolRequest
  scope: Awaited<ReturnType<RoomV2NativeDelivery['resolveToolCaller']>>
  actions: RoomV2AgentActions
  kernel: CollaborationKernelRepository
  repository: RoomV2Repository
}) {
  const { roomId, agentId, request, scope, actions, kernel, repository, tickets } = input
  const { reference } = roomToolInputs.room_get_context.parse(request.arguments)
  if (reference) {
    repository.briefs.authorize(roomId, { kind: 'agent', id: agentId })
    const value =
      reference.kind === 'item'
        ? repository.briefs.items.get(roomId, { kind: 'agent', id: agentId }, reference.id)
        : reference.kind === 'ticket'
          ? (tickets?.list(roomId).find((ticket) => ticket.ticketId === reference.id) ?? null)
          : repository.getEventById(roomId, reference.id)
    if (value && 'sequence' in value && value.sequence > scope.seenSequence) {
      throw new Error('room_brief_reference_not_visible')
    }
    return { success: value !== null, text: JSON.stringify(value) }
  }
  const candidates = kernel.listGrants({ kind: 'room', id: roomId }, agentId)
  const grants = candidates.flatMap((grant) => {
    try {
      actions.authority.grant(roomId, grant.grantId, agentId)
      return [
        {
          grantId: grant.grantId,
          remainingRequests: Math.max(
            0,
            (grant.constraints?.maxRoundTrips ?? 1) -
              repository.countAgentRequests(
                roomId,
                grant.grantId,
                grant.constraints?.renewPerOperatorMessage === true
              )
          ),
          ...(grant.constraints?.organizationTasks
            ? {
                organizationTasks: grant.constraints.organizationTasks,
                ...(grant.constraints.organizationTasks.maxTasks === undefined
                  ? {}
                  : {
                      remainingTasks: Math.max(
                        0,
                        grant.constraints.organizationTasks.maxTasks -
                          kernel.countOrganizationTasks(grant.grantId)
                      )
                    })
              }
            : {})
        }
      ]
    } catch {
      return []
    }
  })
  return {
    success: true,
    text: JSON.stringify({
      roomId,
      agentId,
      ...(repository.contextPolicy.read(roomId)?.confidentiality === 'non_confidential' &&
      repository.contextPolicy.read(roomId)?.itemSessions
        ? {
            brief: repository.briefs.read(roomId, { kind: 'agent', id: agentId }),
            openItems: repository.briefs.pendingReferences(roomId, { kind: 'agent', id: agentId })
          }
        : {}),
      seenSequence: scope.seenSequence,
      members: repository
        .listMembers(roomId)
        .filter((member) => member.status === 'active')
        .map((member) => ({ agentId: member.agentId })),
      incoming: {
        eventId: scope.event.id,
        sender: scope.event.actor,
        ...(scope.event.agentExchange?.phase === 'request'
          ? { replyToMessageId: scope.event.id, grantId: scope.event.agentExchange.grantId }
          : {})
      },
      grants,
      grantsMayBeTruncated: candidates.length === 100
    })
  }
}
