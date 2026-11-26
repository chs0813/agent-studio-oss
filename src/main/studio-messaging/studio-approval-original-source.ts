import type { StudioApprovalDecisions } from './studio-approval-decisions'
import { attentionHandlingSource } from './studio-approval-attention'
import { isDeepStrictEqual } from 'node:util'
import { readExternalWritebackSource } from './studio-external-writeback-source'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { StudioApprovalQueue } from './studio-approval-queue'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { ticketApprovalSourceHash } from '../studio-tickets/studio-ticket-approval-source'
import { nativeActionOriginalResource } from './studio-permission-action-source'
import { approvalRequestForAttention } from './studio-approval-attention'
import { executionReviewReference } from '../../shared/studio-execution-review'
import { readWorkflowApprovalSource } from './studio-workflow-approval-source'
import { studioApprovalAddressedBody } from './studio-approval-request-body'

export function readStudioApprovalSource(
  entry: StudioApprovalEntry,
  agentId: string,
  deps: StudioApprovalDependencies,
  queue: Pick<StudioApprovalQueue, 'canDecide' | 'permissionActions'>
) {
  if (entry.requesterId !== agentId && !queue.canDecide(entry.roomId, entry.attentionId, agentId)) {
    throw new Error('studio_approval_source_reader_denied')
  }
  const item = deps.repository
    .listAttentionItems(entry.roomId)
    .find((item) => item.id === entry.attentionId)
  const request = item ? approvalRequestForAttention(deps.repository, item) : null
  if (request?.approvalPlan) {
    return { ...entry, source: { owner: 'approval_plan', plan: request.approvalPlan } }
  }
  if (request?.externalWritebackAction) {
    return {
      ...entry,
      source: {
        owner: 'external_task',
        ...readExternalWritebackSource(request.externalWritebackAction, deps)
      }
    }
  }
  if (request?.workflowApprovalAction) {
    const source = readWorkflowApprovalSource(request.workflowApprovalAction, deps)
    return {
      ...entry,
      source: {
        owner: 'native_workflow',
        reference: source.action,
        resource: source.resource,
        projectId: source.projectId
      }
    }
  }
  if (request?.attentionReview) {
    const { original, source } = attentionHandlingSource(deps, request)
    return {
      ...entry,
      source: {
        owner: 'original_attention',
        reference: request.attentionReview,
        originalCategory: original.category,
        originalActor: source.actor,
        originalEventType: source.type,
        meaning: '批准只确认接手原记录并关闭提醒，不重做原业务操作。'
      }
    }
  }
  if (request?.recoveryReference) {
    if (
      !isDeepStrictEqual(
        deps.executionReviewReference?.(request.recoveryReference),
        request.recoveryReference
      )
    ) {
      throw new Error('studio_recovery_source_changed')
    }
    return {
      ...entry,
      source: {
        owner: 'original_execution_recovery',
        reference: request.recoveryReference,
        action: 'abandon',
        meaning: '批准：放弃无法核实的这一轮，不重发原消息；若它仍在运行，会等它结束。'
      }
    }
  }
  if (request?.executionReviewAction) {
    const { review, reviewedAt, reviewReadError } = request.executionReviewAction
    const reference = executionReviewReference(request.executionReviewAction)
    if (JSON.stringify(deps.executionReviewReference?.(reference)) !== JSON.stringify(reference)) {
      throw new Error('studio_execution_review_source_changed')
    }
    return {
      ...entry,
      source: {
        owner:
          reference.kind === 'room_native' ? 'original_room_recovery' : 'original_native_queue',
        reference,
        reviewedAt,
        review,
        reviewReadError,
        originalRequest: deps.executionReviewOriginalSource?.(reference)
      }
    }
  }
  if (request?.permissionAction) {
    const action = request.permissionAction
    if (!queue.permissionActions) {
      throw new Error('studio_permission_owner_unavailable')
    }
    const args = queue.permissionActions.readArguments(entry.roomId, action)
    return {
      ...entry,
      source: {
        owner: 'native_tool_rpc',
        actionId: action.actionId,
        projectId: action.projectId,
        permissionId: action.permissionId,
        arguments: args,
        resource: nativeActionOriginalResource(action, args, deps.ticketApprovalSource)
      }
    }
  }
  const action = request?.ticketApprovalAction
  if (!action) {
    return entry
  }
  const ticket = deps.ticketApprovalSource?.(action.ticketId)
  if (!ticket || ticketApprovalSourceHash(ticket) !== action.sourceHash) {
    throw new Error('studio_ticket_approval_source_unverifiable')
  }
  return {
    ...entry,
    source: {
      owner: 'studio_ticket',
      ticketId: ticket.ticketId,
      kind: ticket.kind,
      projectId: ticket.projectId,
      requester: ticket.requester,
      sourceHash: action.sourceHash,
      hire: ticket.hire,
      staffing: ticket.staffing
    }
  }
}

export function studioApprovalEntry(
  deps: Pick<StudioApprovalDependencies, 'repository' | 'describeAgent' | 'ticketApprovalSource'>,
  attentionId: string,
  roomId: string,
  event: RoomV2Event,
  status: 'open' | 'resolved',
  createdAt: string
): StudioApprovalEntry {
  const original =
    event.ticketApprovalAction?.kind === 'proposal'
      ? deps.ticketApprovalSource?.(event.ticketApprovalAction.ticketId)
      : null
  const proposalRuleException =
    original && ticketApprovalSourceHash(original) === event.ticketApprovalAction?.sourceHash
      ? original.ruleException
      : undefined
  const requesterId = event.actor.id
  return {
    attentionId,
    roomId,
    roomTitle: deps.repository.getRoom(roomId)?.title ?? roomId,
    requesterId,
    requesterName: deps.describeAgent(requesterId) ?? requesterId,
    body: studioApprovalAddressedBody(
      event.body ?? '',
      deps.repository.latestApprovalRoute?.(event)?.approvalRecord ?? event.approvalRecord,
      deps.describeAgent
    ),
    ...(event.claudeAiConnectorsRequest ? { claudeAiConnectors: true } : {}),
    ...(proposalRuleException ? { proposalRuleException } : {}),
    status,
    createdAt
  }
}

export function listApprovalEntries(
  deps: StudioApprovalDependencies,
  decisions: Pick<StudioApprovalDecisions, 'decision'>
): StudioApprovalEntry[] {
  return deps.repository
    .listRooms()
    .filter((room) => room.status === 'active')
    .flatMap((room) =>
      deps.repository
        .listAttentionItems(room.id)
        .filter(
          (item) =>
            item.status === 'open' &&
            (item.category === 'approval_required' || item.category === 'human_required')
        )
        .flatMap((item) => {
          const event = approvalRequestForAttention(deps.repository, item)
          if (
            !event ||
            (item.category === 'human_required' &&
              (!event.executionReviewAction || decisions.decision(room.id, item.id)))
          ) {
            return []
          }
          return event
            ? [studioApprovalEntry(deps, item.id, room.id, event, 'open', item.createdAt)]
            : []
        })
    )
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}
