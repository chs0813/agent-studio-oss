import { decideApprovalOrPlan } from './studio-approval-plan'
import {
  claimApprovalPlan,
  assertApprovalPlanUse,
  completeApprovalPlanUse,
  reconcileApprovalPlans
} from './studio-permission-plan'
import type { StudioApprovalPlanUse } from '../../shared/studio-approval-plan'
import type { NativeSessionToolResult } from '../../shared/native-session-tool-types'
import { requestAttentionHandling, closeResolvedHandling } from './studio-attention-recovery'
import { requestRecoveryHandling } from './studio-recovery-request'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import * as connectors from './studio-claude-ai-connectors-approval'
import type { StudioExternalWritebackAction } from '../../shared/studio-external-task-writeback'
import { readStudioApprovalSource, listApprovalEntries } from './studio-approval-original-source'
import { approvalRequestForAttention } from './studio-approval-attention'
import type { StudioExecutionReviewAction } from '../../shared/studio-execution-review'
import { StudioApprovalDecisions } from './studio-approval-decisions'
export { isStudioApproval } from './studio-approval-decisions'
import { StudioApprovalRequests } from './studio-approval-requests'
export { studioApprovalRequestId, studioApprovalAttentionId } from './studio-approval-requests'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { StudioApprovalListSchema, type StudioApprovalEntry } from '../../shared/studio-approval'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioPermissionActions } from './studio-permission-actions'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'
import type { StudioRoomMentionAction } from '../../shared/studio-room-mention-action'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioWorkflowApprovalAction } from '../../shared/studio-workflow-approval'
import { canAgentDecideApproval } from './studio-approval-agent-authority'
import { findStudioApprovalStatusNote } from './studio-approval-status-note'
import type { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'

export { studioApprovalTools } from './studio-approval-tools'

/**
 * One queue for everything that needs the operator's yes. A request is a message from the Agent
 * in its Room plus an open approval item there; the operator's decision resolves the item and
 * comes back to the Agent as a message, which starts its next turn.
 */
export class StudioApprovalQueue {
  permissionActions?: StudioPermissionActions
  /** Opens a Room for an Agent that requests approval from its private session without one. */
  agentApprovalRoom?: (agentId: string) => string
  previewPolicyRoute(input: Parameters<StudioApprovalPolicyOwner['prepare']>[0]) {
    return this.deps.policy?.prepare(input).route
  }
  private readonly requests: StudioApprovalRequests
  private readonly decisions: StudioApprovalDecisions

  constructor(private readonly deps: StudioApprovalDependencies) {
    this.requests = new StudioApprovalRequests(deps, (roomId, attentionId) =>
      this.applyPolicyDecision(roomId, attentionId)
    )
    this.decisions = new StudioApprovalDecisions(deps)
  }
  get hasRoomMentionOwner(): boolean {
    return !!this.deps.roomMentionDecided
  }
  get hasPolicy(): boolean {
    return !!this.deps.policy
  }
  hasConfiguredPolicy = (kind: Parameters<StudioApprovalPolicyOwner['hasConfigured']>[0]) =>
    this.deps.policy?.hasConfigured(kind) ?? false
  get hasDecisionMemoOwner(): boolean {
    return !!this.deps.decisionMemoDecided
  }
  get hasTicketApprovalOwner(): boolean {
    return !!this.deps.ticketApprovalDecided
  }

  get hasWorkflowApprovalOwner(): boolean {
    return !!this.deps.workflowApprovalSource && !!this.deps.workflowApprovalDecided
  }

  requestExternalWriteback(action: StudioExternalWritebackAction) {
    return this.requests.requestExternalWriteback(action)
  }
  registerExternalWritebackOwner(
    bindings: Required<
      Pick<
        StudioApprovalDependencies,
        'externalWritebackSource' | 'externalWritebackDecided' | 'externalWritebackReconcile'
      >
    >
  ) {
    Object.assign(this.deps, bindings)
  }
  registerWorkflowApprovalOwner(
    bindings: Required<
      Pick<
        StudioApprovalDependencies,
        'workflowApprovalSource' | 'workflowApprovalDecided' | 'workflowApprovalReconcile'
      >
    >
  ): () => void {
    Object.assign(this.deps, bindings)
    return () => {
      if (this.deps.workflowApprovalDecided === bindings.workflowApprovalDecided) {
        this.deps.workflowApprovalSource = undefined
        this.deps.workflowApprovalDecided = undefined
        this.deps.workflowApprovalReconcile = undefined
      }
    }
  }
  registerExecutionReviewOwner(
    bindings: Required<
      Pick<
        StudioApprovalDependencies,
        'executionReviewReference' | 'executionReviewDecided' | 'executionReviewReconcile'
      >
    > &
      Pick<StudioApprovalDependencies, 'executionReviewOriginalSource'>
  ): () => void {
    Object.assign(this.deps, bindings)
    return () => {
      if (this.deps.executionReviewDecided === bindings.executionReviewDecided) {
        this.deps.executionReviewReference = undefined
        this.deps.executionReviewOriginalSource = undefined
        this.deps.executionReviewDecided = undefined
        this.deps.executionReviewReconcile = undefined
      }
    }
  }
  registerTicketApprovalOwner(
    bindings: Required<
      Pick<
        StudioApprovalDependencies,
        | 'ticketApprovalSource'
        | 'ticketApprovalCanDecide'
        | 'ticketApprovalDecided'
        | 'ticketApprovalReconcile'
      >
    >
  ): () => void {
    Object.assign(this.deps, bindings)
    return () => {
      if (this.deps.ticketApprovalDecided === bindings.ticketApprovalDecided) {
        this.deps.ticketApprovalSource = undefined
        this.deps.ticketApprovalCanDecide = undefined
        this.deps.ticketApprovalDecided = undefined
        this.deps.ticketApprovalReconcile = undefined
      }
    }
  }
  registerDecisionMemoOwner(
    decided: NonNullable<StudioApprovalDependencies['decisionMemoDecided']>,
    reconcile: () => void,
    canDecide?: StudioApprovalDependencies['decisionMemoCanDecide']
  ): () => void {
    this.deps.decisionMemoDecided = decided
    this.deps.decisionMemoReconcile = reconcile
    this.deps.decisionMemoCanDecide = canDecide
    return () => {
      if (this.deps.decisionMemoDecided === decided) {
        this.deps.decisionMemoDecided = undefined
        this.deps.decisionMemoReconcile = undefined
        this.deps.decisionMemoCanDecide = undefined
      }
    }
  }
  canDecide(roomId: string, attentionId: string, agentId: string): boolean {
    const item = this.deps.repository
      .listAttentionItems(roomId)
      .find((item) => item.id === attentionId)
    const request = item ? approvalRequestForAttention(this.deps.repository, item) : null
    const record = request ? this.deps.policy?.latest(request) : undefined
    return !!request && canAgentDecideApproval(this.deps, request, record, agentId)
  }
  projectForApproval(roomId: string, attentionId: string): string | null {
    const item = this.deps.repository
      .listAttentionItems(roomId)
      .find((item) => item.id === attentionId)
    const request = item ? approvalRequestForAttention(this.deps.repository, item) : null
    return (
      (request
        ? (this.deps.policy?.latest(request)?.projectId ?? request.permissionAction?.projectId)
        : null) ?? null
    )
  }

  /** Runs an approval tool for an Agent in `roomId`, or returns null when the tool is not one. */
  execute(
    tool: string,
    args: unknown,
    caller: { agentId: string; roomId: string | null }
  ): { success: true; text: string } | null {
    if (tool === 'studio_decide_approval') {
      return { success: true, text: this.decide(args, caller.agentId) }
    }
    const report = this.deps.reportTool?.(tool, args, caller.agentId)
    if (report) {
      return report
    }
    if (tool === 'studio_list_approvals') {
      const filter = StudioApprovalListSchema.parse(args)
      const entries = this.list().filter(
        (entry) =>
          (!filter.roomId || entry.roomId === filter.roomId) &&
          (!filter.attentionId || entry.attentionId === filter.attentionId)
      )
      const note = entries.length
        ? null
        : findStudioApprovalStatusNote(this.deps.repository, filter)
      return {
        success: true,
        text: JSON.stringify(
          note
            ? [note]
            : filter.attentionId
              ? entries.map((entry) => this.readOriginalRequest(entry, caller.agentId))
              : entries
        )
      }
    }
    if (tool !== 'studio_request_approval') {
      return null
    }
    return connectors.executeRequest(this, args, caller, this.deps)
  }

  private readOriginalRequest(entry: StudioApprovalEntry, agentId: string) {
    return readStudioApprovalSource(entry, agentId, this.deps, this)
  }

  request(...args: Parameters<StudioApprovalRequests['request']>): StudioApprovalEntry {
    return this.requests.request(...args)
  }
  requestPermission(
    roomId: string,
    action: StudioPermissionAction,
    use?: StudioApprovalPlanUse
  ): StudioApprovalEntry {
    return this.requests.requestPermission(roomId, action, use)
  }

  requestKnowledgeOperator(
    roomId: string,
    input: unknown,
    decision: 'approve' | 'decline'
  ): StudioApprovalEntry {
    return this.requests.requestKnowledgeOperator(roomId, input, decision)
  }
  requestRoomMention(reply: RoomV2Event, action: StudioRoomMentionAction): StudioApprovalEntry {
    return this.requests.requestRoomMention(reply, action)
  }
  requestDecisionMemo(reply: RoomV2Event): StudioApprovalEntry {
    return this.requests.requestDecisionMemo(reply)
  }
  requestTicketApproval(ticket: StudioTicket): StudioApprovalEntry {
    return this.requests.requestTicketApproval(ticket)
  }
  requestWorkflowApproval(action: StudioWorkflowApprovalAction): StudioApprovalEntry {
    return this.requests.requestWorkflowApproval(action)
  }
  closeRecoveryRequest = (request: RoomV2Event, summary: string) =>
    closeResolvedHandling(this.deps, request, summary)
  requestAttentionRecovery = (roomId: string, attentionId: string) =>
    requestAttentionHandling(this.deps, roomId, attentionId)
  describeAgent = (agentId: string) => this.deps.describeAgent(agentId)
  requestRecovery(reference: StudioExecutionReviewReference): StudioApprovalEntry {
    return requestRecoveryHandling(this.deps, reference)
  }

  requestExecutionReview(action: StudioExecutionReviewAction): StudioApprovalEntry {
    return this.requests.requestExecutionReview(action)
  }

  /** Open requests across every Room, oldest first. */
  currentClaudeAiConnectorGrant = (agentId: string) => connectors.currentGrant(this.deps, agentId)

  list(): StudioApprovalEntry[] {
    return listApprovalEntries(this.deps, this.decisions)
  }

  decide = (input: unknown, byAgentId?: string, expired = false) =>
    decideApprovalOrPlan(this.deps, this.decisions, input, byAgentId, expired)
  claimPlanUse = (action: StudioPermissionAction) => claimApprovalPlan(this.deps, action)
  assertPlanUse = (use: StudioApprovalPlanUse, action: StudioPermissionAction) =>
    assertApprovalPlanUse(this.deps, use, action)
  completePlanUse = (
    use: StudioApprovalPlanUse,
    action: StudioPermissionAction,
    result: NativeSessionToolResult
  ) => completeApprovalPlanUse(this.deps, use, action, result)
  reconcilePlans = () =>
    reconcileApprovalPlans(this.deps, (id) => this.permissionActions?.hasPendingAction(id) ?? false)

  decision = (roomId: string, attentionId: string) => this.decisions.decision(roomId, attentionId)

  reconcilePolicy = () => {
    this.decisions.reconcile()
    this.deps.policy?.reconcile(this)
    this.permissionActions?.reconcile()
    this.reconcilePlans()
    this.deps.roomMentionReconcile?.()
    this.deps.decisionMemoReconcile?.()
    this.deps.ticketApprovalReconcile?.()
    this.deps.executionReviewReconcile?.()
    this.deps.workflowApprovalReconcile?.()
    this.deps.externalWritebackReconcile?.()
  }

  applyPolicyDecision(roomId: string, attentionId: string) {
    const item = this.deps.repository
      .listAttentionItems(roomId)
      .find((entry) => entry.id === attentionId)
    const request = item ? approvalRequestForAttention(this.deps.repository, item) : null
    const record = request ? this.deps.policy?.latest(request) : undefined
    if (record?.route.mode !== 'auto' && record?.route.mode !== 'forbidden') {
      throw new Error('studio_approval_policy_decision_denied')
    }
    return this.decisions.decidePolicy({
      roomId,
      attentionId,
      decision: record.route.mode === 'auto' ? 'approve' : 'decline'
    })
  }
}
