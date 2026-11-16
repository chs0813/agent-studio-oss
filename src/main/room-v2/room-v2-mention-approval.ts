import type { RoomV2Event } from '../../shared/room-v2-types'
import type {
  StudioRoomMentionAction,
  StudioRoomMentionExecution
} from '../../shared/studio-room-mention-action'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { studioApprovalAttentionId } from '../studio-messaging/studio-approval-queue'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-decisions'
import type { RoomV2Repository } from './room-v2-repository'

export const roomMentionApprovalId = (kind: StudioRoomMentionAction['kind'], replyId: string) =>
  studioApprovalAttentionId(`room-mention:${kind}:${replyId}`)
const claimId = (requestId: string) => `${requestId}:mention-claim`
const resultId = (requestId: string) => `${requestId}:mention-result`

type Dependencies = {
  repository: RoomV2Repository
  issueGrant: (input: unknown) => unknown
  route: (reply: RoomV2Event) => void
  now?: () => Date
  isAgentCurrent?: (agentId: string) => boolean
}

/** WP16 owns decisions; the original Room owner claims and applies only the referenced message. */
export function registerRoomMentionApprovals(deps: Dependencies) {
  const existing = studioApprovalsFor(deps.repository)
  if (existing.hasRoomMentionOwner) {
    return existing
  }
  const queue = studioApprovalsFor(deps.repository, {
    roomMentionDecided: (request, decision, outcome) => {
      if (outcome === 'approve') {
        applyRoomMention(deps, request, decision)
      } else {
        recordMentionExecution(deps, request, decision, 'not_started')
      }
    },
    roomMentionReconcile: () => {
      for (const room of deps.repository.listRooms()) {
        if (room.status !== 'active') {
          continue
        }
        for (const item of deps.repository.listRoomApprovalRecovery(room.id)) {
          const request = deps.repository.getEventById(room.id, item.source.id)
          const outcome = queue.decision(room.id, item.id)
          const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
          if (!request?.roomMentionAction || !outcome || !decision) {
            deps.repository.putAttentionItem({
              ...item,
              status: 'open',
              category: 'human_required',
              updatedAt: (deps.now?.() ?? new Date()).toISOString()
            })
          } else if (outcome === 'approve') {
            applyRoomMention(deps, request, decision)
          } else {
            recordMentionExecution(deps, request, decision, 'not_started')
          }
        }
      }
    }
  })
  return queue
}

function applyRoomMention(deps: Dependencies, request: RoomV2Event, decision: RoomV2Event): void {
  const { repository } = deps
  const action = request.roomMentionAction
  if (!action || request.actor.kind !== 'agent') {
    return
  }
  const prior = repository.getEventById(request.roomId, resultId(request.id))
  if (prior?.roomMentionExecution?.state === 'returned') {
    return
  }
  const markReview = () => {
    const item = repository
      .listAttentionItems(request.roomId)
      .find((entry) => entry.source.id === request.id)
    if (item) {
      repository.putAttentionItem({
        ...item,
        category: 'human_required',
        status: 'open',
        updatedAt: (deps.now?.() ?? new Date()).toISOString()
      })
    }
  }
  if (prior || repository.getEventById(request.roomId, claimId(request.id))) {
    markReview()
    return
  }
  const append = (state: StudioRoomMentionExecution['state']) =>
    recordMentionExecution(deps, request, decision, state)
  try {
    const reply = repository.getEventById(request.roomId, action.replyId)
    if (
      !reply ||
      reply.actor.kind !== 'agent' ||
      reply.actor.id !== request.actor.id ||
      repository.getRoom(request.roomId)?.status !== 'active' ||
      !repository
        .listMembers(request.roomId)
        .some(
          (member) =>
            member.agentId === request.actor.id &&
            member.status === 'active' &&
            (member.membershipEpoch ?? 0) === action.membershipEpoch
        ) ||
      (deps.isAgentCurrent && !deps.isAgentCurrent(request.actor.id)) ||
      (action.kind === 'mention_all' && reply.permissionReceipt?.mentionAll !== 'approval')
    ) {
      markReview()
      return
    }
    if (append('claimed').replayed) {
      markReview()
      return
    }
    if (action.kind === 'grant') {
      deps.issueGrant({
        roomId: request.roomId,
        agentId: request.actor.id,
        // Renewing, so one approval does not have to be repeated every 10 round trips.
        // An automatic renewal covers only this message, never a later cross-department @.
        maxRoundTrips:
          decision.approvalRecord?.decidedBy === 'auto'
            ? Math.max(1, request.approvalRecord?.communicationParticipants?.length ?? 1)
            : 30,
        renewing: decision.approvalRecord?.decidedBy !== 'auto',
        idempotencyKey: `mention-grant-${action.legacyAttentionId ?? roomMentionApprovalId('grant', reply.id)}`
      })
    }
    deps.route(reply)
    // Returned means the original router accepted the action, not that downstream work completed.
    append('returned')
  } catch {
    if (
      repository.getEventById(request.roomId, resultId(request.id))?.roomMentionExecution?.state ===
      'returned'
    ) {
      return
    }
    markReview()
    try {
      append('unverifiable')
    } catch {
      /* The durable claim already prevents automatic replay. */
    }
  }
}

function recordMentionExecution(
  deps: Dependencies,
  request: RoomV2Event,
  decision: RoomV2Event,
  state: StudioRoomMentionExecution['state']
) {
  if (!request.roomMentionAction) {
    throw new Error('room_mention_approval_source_invalid')
  }
  const id = state === 'claimed' ? claimId(request.id) : resultId(request.id)
  return deps.repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: request.roomId,
    type: 'approval',
    actor: { kind: 'system', id: 'studio:room-mention-execution' },
    correlationId: request.correlationId,
    causationId: decision.id,
    roomMentionExecution: {
      schemaVersion: 1,
      requestId: request.id,
      replyId: request.roomMentionAction.replyId,
      decisionId: decision.id,
      state
    },
    createdAt: (deps.now?.() ?? new Date()).toISOString()
  })
}

export function roomMentionPermissionApproved(
  repository: RoomV2Repository,
  reply: RoomV2Event
): boolean {
  const attentionId = roomMentionApprovalId('mention_all', reply.id)
  const item = repository.listAttentionItems(reply.roomId).find((entry) => entry.id === attentionId)
  const request = item ? repository.getEventById(reply.roomId, item.source.id) : null
  if (
    !request?.roomMentionAction ||
    request.roomMentionAction.replyId !== reply.id ||
    studioApprovalsFor(repository).decision(reply.roomId, attentionId) !== 'approve'
  ) {
    return false
  }
  const claim = repository.getEventById(reply.roomId, claimId(request.id))
  const result = repository.getEventById(reply.roomId, resultId(request.id))
  return (
    claim?.roomMentionExecution?.replyId === reply.id &&
    result?.roomMentionExecution?.state !== 'unverifiable'
  )
}
