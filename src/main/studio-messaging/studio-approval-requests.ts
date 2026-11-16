import { prepareApprovalPlan, planBody } from './studio-approval-plan'
import type { StudioApprovalPlanUse } from '../../shared/studio-approval-plan'
import { prepareRequestApprovalRecord } from './studio-approval-policy-preparation'
import * as connectors from './studio-claude-ai-connectors-approval'
import { externalWritebackRequest } from './studio-external-writeback-source'
import type { StudioExternalWritebackAction } from '../../shared/studio-external-task-writeback'
import { studioApprovalRequestBody } from './studio-approval-request-body'
import { operatorKnowledgeRequest } from './studio-knowledge-approval'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import { studioApprovalEntry } from './studio-approval-original-source'
import { roomMentionApprovalSource } from './studio-room-mention-source'
import { executionReviewApprovalSource } from './studio-execution-review-source'
import { executionReviewRequestId } from './studio-approval-attention'
import type { StudioExecutionReviewAction } from '../../shared/studio-execution-review'
import { decisionMemoApprovalSource } from './studio-decision-memo-source'
import { ticketApprovalRequest } from '../studio-tickets/studio-ticket-approval-source'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioWorkflowApprovalAction } from '../../shared/studio-workflow-approval'
import { workflowApprovalRequest } from './studio-workflow-approval-source'
import { isStudioApproval } from './studio-approval-decisions'
import type * as Approval from './studio-approval-dependencies'
import { studioApprovalHash as hash } from './studio-approval-attention'
import * as nativeAction from './studio-native-action-approval'
import {
  StudioPermissionActionSchema,
  type StudioPermissionAction
} from '../../shared/studio-permission-action'
import {
  STUDIO_APPROVAL_ATTENTION_PREFIX,
  type StudioApprovalEntry
} from '../../shared/studio-approval'
import type { StudioRoomMentionAction } from '../../shared/studio-room-mention-action'

export { studioApprovalRequestId, studioApprovalAttentionId } from './studio-approval-attention'

/** Request construction and projection within the original approval queue. */
export class StudioApprovalRequests {
  private readonly now: () => Date
  constructor(
    private readonly deps: Approval.StudioApprovalDependencies,
    private readonly applyPolicyDecision: (roomId: string, attentionId: string) => void
  ) {
    this.now = deps.now ?? (() => new Date())
  }

  request(
    agentId: string,
    roomId: string,
    input: unknown,
    idempotencyKey?: string,
    communicationParticipants?: readonly string[]
  ) {
    return this.requestWithinOwner(agentId, roomId, input, idempotencyKey, {
      communicationParticipants
    })
  }

  requestExternalWriteback(action: StudioExternalWritebackAction): StudioApprovalEntry {
    return this.requestWithinOwner(...externalWritebackRequest(action, this.deps))
  }

  requestKnowledgeOperator(
    roomId: string,
    input: unknown,
    decision: 'approve' | 'decline'
  ): StudioApprovalEntry {
    const request = operatorKnowledgeRequest(roomId, input, decision)
    return this.requestWithinOwner(ROOM_LOCAL_OPERATOR_ID, roomId, request.input, request.key, {
      operatorKnowledge: true
    })
  }

  requestPermission(
    roomId: string,
    actionInput: StudioPermissionAction,
    permissionPlanUse?: StudioApprovalPlanUse
  ): StudioApprovalEntry {
    const action = StudioPermissionActionSchema.parse(actionInput)
    return this.requestWithinOwner(
      action.agentId,
      roomId,
      {
        category: 'irreversible',
        title: `${nativeAction.nativeActionApprovalLabel(action.permissionId)}：${action.permissionId}`,
        detail: `批准仅用于当前原生回合的这一次调用。项目：${action.projectId ?? '未绑定项目'}；调用已绑定参数摘要，原回合失效后不会重放。`
      },
      action.actionId,
      { permission: action, permissionPlanUse }
    )
  }

  requestExecutionReview(action: StudioExecutionReviewAction): StudioApprovalEntry {
    const source = executionReviewApprovalSource(action, this.deps)
    return this.requestWithinOwner(action.agentId, action.roomId, source.input, undefined, {
      executionReview: source.action
    })
  }

  requestRoomMention(reply: RoomV2Event, action: StudioRoomMentionAction): StudioApprovalEntry {
    return this.requestWithinOwner(
      ...roomMentionApprovalSource(reply, action, this.deps.repository, this.deps.describeAgent)
    )
  }

  requestDecisionMemo(reply: RoomV2Event): StudioApprovalEntry {
    const source = decisionMemoApprovalSource(this.deps.repository, reply)
    return this.requestWithinOwner(source.agentId, source.roomId, source.input, source.key, {
      memo: source.memo
    })
  }

  requestTicketApproval(input: StudioTicket): StudioApprovalEntry {
    return this.requestWithinOwner(...ticketApprovalRequest(input, this.deps))
  }

  requestWorkflowApproval(action: StudioWorkflowApprovalAction): StudioApprovalEntry {
    return this.requestWithinOwner(...workflowApprovalRequest(action, this.deps))
  }

  private requestWithinOwner(
    agentId: string,
    roomId: string,
    input: unknown,
    idempotencyKey?: string,
    source: Approval.StudioApprovalSource = {}
  ): StudioApprovalEntry {
    const {
      permission: action,
      roomMention,
      memo,
      ticket,
      executionReview,
      workflow,
      operatorKnowledge,
      externalWriteback
    } = source
    const request = connectors.parseRequest(input, agentId, this.deps)
    const approvalPlan = prepareApprovalPlan(this.deps, request)
    const extension =
      request.category === 'discussion' && request.discussion
        ? this.deps.prepareDiscussion?.(agentId, roomId, request.discussion)
        : undefined
    if (
      (request.category === 'discussion' && !extension) ||
      (request.category !== 'discussion' && request.discussion)
    ) {
      throw new Error('studio_discussion_approval_invalid')
    }
    const room = this.deps.repository.getRoom(roomId)
    if (
      room?.status !== 'active' ||
      (!operatorKnowledge &&
        !externalWriteback &&
        !this.deps.repository
          .listMembers(roomId)
          .some((member) => member.agentId === agentId && member.status === 'active'))
    ) {
      throw new Error('studio_approval_not_a_member')
    }
    const at = this.now().toISOString()
    const id = executionReview
      ? executionReviewRequestId(executionReview.attentionId)
      : `room-approval-request-${hash(idempotencyKey ?? (extension ? `${roomId}:${extension.startId}:${extension.baseRound}` : `${roomId}:${agentId}:${request.title}:${at}`))}`
    const existing = this.deps.repository.getEventById(roomId, id)
    const previous =
      existing &&
      this.deps.repository
        .listAttentionItems(roomId)
        .find((item) =>
          executionReview
            ? item.id === executionReview.attentionId
            : item.source.id === existing.id && isStudioApproval(item.id)
        )
    if (existing) {
      if ((action || roomMention || memo || ticket) && previous?.category === 'human_required') {
        throw new Error('studio_permission_original_execution_review_required')
      }
      if (
        JSON.stringify(existing.externalWritebackAction) !==
          JSON.stringify(externalWriteback?.action) ||
        JSON.stringify(existing.permissionAction) !== JSON.stringify(action) ||
        JSON.stringify(existing.roomMentionAction) !== JSON.stringify(roomMention) ||
        JSON.stringify(existing.decisionMemoAction) !== JSON.stringify(memo?.action) ||
        JSON.stringify(existing.ticketApprovalAction) !== JSON.stringify(ticket?.action) ||
        JSON.stringify(existing.workflowApprovalAction) !== JSON.stringify(workflow?.action) ||
        JSON.stringify(existing.executionReviewAction) !== JSON.stringify(executionReview) ||
        JSON.stringify(existing.knowledgeApproval) !== JSON.stringify(request.knowledge) ||
        JSON.stringify(existing.approvalPlan) !== JSON.stringify(approvalPlan) ||
        JSON.stringify(existing.permissionPlanUse) !== JSON.stringify(source.permissionPlanUse) ||
        !connectors.matchesRequestPayload(existing, request)
      ) {
        throw new Error('studio_permission_action_conflict')
      }
      if (previous) {
        return studioApprovalEntry(
          this.deps,
          previous.id,
          roomId,
          existing,
          previous.status,
          previous.createdAt
        )
      }
    }
    const approvalRecord = existing
      ? existing.approvalRecord
      : prepareRequestApprovalRecord(this.deps, { request, source, extension, agentId, roomId, id })
    const originalAttention =
      executionReview?.kind === 'room_native'
        ? this.deps.repository
            .listAttentionItems(roomId)
            .find(
              (item) =>
                item.id === executionReview.attentionId &&
                item.category === 'human_required' &&
                item.status === 'open'
            )
        : undefined
    if (executionReview?.kind === 'room_native' && !originalAttention) {
      throw new Error('studio_execution_review_attention_changed')
    }
    const { event } = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId,
      type: 'message',
      actor:
        operatorKnowledge || externalWriteback
          ? { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID }
          : { kind: 'agent', id: agentId },
      ...(operatorKnowledge ? { knowledgeApprovalOrigin: 'operator-review' as const } : {}),
      intentHash: `approval-intent-${hash(id)}`,
      correlationId: executionReview?.attentionId ?? id,
      ...(executionReview?.kind === 'room_native' ? { causationId: executionReview.eventId } : {}),
      body:
        studioApprovalRequestBody(
          request,
          source,
          approvalRecord?.route.mode === 'superior' && approvalRecord.route.approverId
            ? (this.deps.describeAgent(approvalRecord.route.approverId) ??
                approvalRecord.route.approverId)
            : '用户'
        ) +
        (approvalPlan
          ? `\n方案：${approvalPlan.reference.kind}:${approvalPlan.reference.id}\n每条一次；用完或工单关闭后失效，用户可随时撤销剩余条目。\n${planBody(approvalPlan)}`
          : ''),
      sourceRef: { kind: 'approval', id },
      ...(request.knowledge ? { knowledgeApproval: request.knowledge } : {}),
      ...connectors.requestFields(request),
      ...(extension ? { discussionExtension: extension } : {}),
      ...(approvalRecord ? { approvalRecord } : {}),
      ...(approvalPlan ? { approvalPlan } : {}),
      ...(source.permissionPlanUse ? { permissionPlanUse: source.permissionPlanUse } : {}),
      ...(action ? { permissionAction: action } : {}),
      ...(roomMention ? { roomMentionAction: roomMention } : {}),
      ...(memo ? { decisionMemoAction: memo.action } : {}),
      ...(ticket ? { ticketApprovalAction: ticket.action } : {}),
      ...(workflow ? { workflowApprovalAction: workflow.action } : {}),
      ...(externalWriteback ? { externalWritebackAction: externalWriteback.action } : {}),
      ...(executionReview ? { executionReviewAction: executionReview } : {}),
      createdAt: at
    })
    const item =
      originalAttention ??
      this.deps.repository.putAttentionItem({
        schemaVersion: 2,
        id: executionReview?.attentionId ?? `${STUDIO_APPROVAL_ATTENTION_PREFIX}${hash(event.id)}`,
        roomId,
        source: { kind: 'event', id: event.id },
        category: executionReview ? 'human_required' : 'approval_required',
        status: 'open',
        createdAt: at,
        updatedAt: at
      })
    const entry = studioApprovalEntry(this.deps, item.id, roomId, event, 'open', at)
    if (approvalRecord?.route.mode === 'auto' || approvalRecord?.route.mode === 'forbidden') {
      this.applyPolicyDecision(roomId, entry.attentionId)
      return { ...entry, status: 'resolved' }
    }
    if (!operatorKnowledge && approvalRecord && this.deps.policy) {
      this.deps.policy?.forward(event, entry, approvalRecord)
    } else if (extension && (!approvalRecord || approvalRecord.route.mode === 'superior')) {
      this.deps.discussionRequested?.(event, entry)
    }
    return entry
  }
}
