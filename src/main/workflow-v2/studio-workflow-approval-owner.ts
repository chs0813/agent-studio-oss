import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  StudioWorkflowApprovalActionSchema,
  type StudioWorkflowApprovalAction
} from '../../shared/studio-workflow-approval'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-attention'
import type { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import { workflowFailureCode } from '../workflow/workflow-data-plane-utils'

type Dependencies = {
  store: Pick<StudioTicketStore, 'get' | 'list'>
  tickets: Pick<StudioTicketService, 'post'>
  approvals: StudioApprovalQueue
  native: NativeWorkflowExecutionAuthority
  rooms: Pick<RoomV2Repository, 'getEventById' | 'listAttentionItems' | 'putAttentionItem'>
  changed: (workflowRunId: string) => void
}

/** WP16 owns approval decisions; this adapter only continues the original native gate. */
export class StudioWorkflowApprovalOwner {
  private readonly unregister: () => void
  private readonly running = new Map<string, Promise<void>>()
  private closed = false
  constructor(private readonly deps: Dependencies) {
    this.unregister = deps.approvals.registerWorkflowApprovalOwner({
      workflowApprovalSource: (action) => this.source(action),
      workflowApprovalDecided: (request, decision, verdict) =>
        this.decided(request, decision, verdict),
      workflowApprovalReconcile: () => this.reconcile()
    })
  }

  close(): void {
    this.closed = true
    this.unregister()
  }

  private canonical(ticket: StudioTicket, workflowRunId: string, nodeId: string) {
    if (
      ticket.execution?.mode !== 'workflow' ||
      ticket.execution.workflowRunId !== workflowRunId ||
      !ticket.dispatch
    ) {
      throw new Error('studio_workflow_ticket_binding_unverifiable')
    }
    const original = this.deps.native.readApprovalSource(workflowRunId, nodeId)
    if (!original) {
      throw new Error('studio_workflow_gate_unavailable')
    }
    const { gate, executionPlanHash, expiresInMs } = original
    if (
      original.correlationId !== ticket.ticketId ||
      original.workflowId !== ticket.execution.workflowId ||
      original.definitionVersion !== ticket.execution.definitionVersion
    ) {
      throw new Error('studio_workflow_gate_source_changed')
    }
    if (executionPlanHash !== ticket.execution.executionPlanHash) {
      throw new Error('studio_workflow_gate_source_changed')
    }
    const reference = {
      schemaVersion: 1,
      ticketId: ticket.ticketId,
      workflowRunId,
      nodeId,
      gateId: gate.id,
      agentId: ticket.dispatch.leadAgentId,
      roomId: ticket.dispatch.roomId
    }
    const sourceHash = createHash('sha256')
      .update(
        JSON.stringify({
          ...reference,
          question: gate.question,
          createdAt: gate.created_at,
          executionPlanHash
        })
      )
      .digest('hex')
    const action = StudioWorkflowApprovalActionSchema.parse({ ...reference, sourceHash })
    return {
      action,
      title: `工作流节点审核：${ticket.title}`.slice(0, 200),
      detail: gate.question.slice(0, 4000),
      projectId: ticket.projectId,
      resource: {
        ticketId: ticket.ticketId,
        workflowRunId,
        nodeId,
        executionPlanHash,
        gate,
        expiresInMs
      }
    }
  }

  source(input: StudioWorkflowApprovalAction) {
    const action = StudioWorkflowApprovalActionSchema.parse(input)
    const ticket = this.deps.store.get(action.ticketId)
    if (!ticket) {
      throw new Error('studio_workflow_ticket_missing')
    }
    const source = this.canonical(ticket, action.workflowRunId, action.nodeId)
    if (source.resource.gate.status !== 'pending') {
      throw new Error('studio_workflow_gate_not_pending')
    }
    if (JSON.stringify(source.action) !== JSON.stringify(action)) {
      throw new Error('studio_workflow_gate_source_changed')
    }
    return source
  }

  observe(ticket: StudioTicket, run: WorkflowRunRecord): void {
    if (
      this.closed ||
      ticket.execution?.mode !== 'workflow' ||
      run.workflowRunId !== ticket.execution.workflowRunId
    ) {
      return
    }
    for (const node of run.nodes) {
      if (node.kind !== 'approval') {
        continue
      }
      if (node.status !== 'waiting_approval') {
        if (node.approvalId) {
          this.settleAttention(ticket, run.workflowRunId, node.nodeId)
        }
        continue
      }
      const source = this.canonical(ticket, run.workflowRunId, node.nodeId)
      if (source.resource.gate.status !== 'pending') {
        continue
      }
      const entry = this.deps.approvals.requestWorkflowApproval(source.action)
      const verdict = this.deps.approvals.decision(entry.roomId, entry.attentionId)
      if (verdict) {
        const decision = this.deps.rooms.getEventById(
          entry.roomId,
          studioApprovalDecisionId(entry.attentionId)
        )
        if (!decision) {
          throw new Error('studio_workflow_decision_source_unverifiable')
        }
        this.continue(source.action, verdict, decision.actor.id)
      }
    }
  }

  private settleAttention(ticket: StudioTicket, workflowRunId: string, nodeId: string): void {
    const source = this.canonical(ticket, workflowRunId, nodeId)
    if (source.resource.gate.status === 'pending') {
      return
    }
    for (const item of this.deps.rooms.listAttentionItems(source.action.roomId, 'open')) {
      const request = this.deps.rooms.getEventById(item.roomId, item.source.id)
      if (isDeepStrictEqual(request?.workflowApprovalAction, source.action)) {
        // The original gate ended; close its projection without inventing a WP16 decision.
        this.deps.rooms.putAttentionItem({
          ...item,
          status: 'resolved',
          updatedAt: new Date().toISOString()
        })
      }
    }
  }

  private decided(
    request: RoomV2Event,
    decision: RoomV2Event,
    verdict: 'approve' | 'decline'
  ): void {
    if (!request.workflowApprovalAction) {
      throw new Error('studio_workflow_gate_reference_missing')
    }
    this.source(request.workflowApprovalAction)
    this.continue(request.workflowApprovalAction, verdict, decision.actor.id)
  }

  private continue(
    action: StudioWorkflowApprovalAction,
    verdict: 'approve' | 'decline',
    actorId: string
  ): void {
    if (this.closed || this.running.has(action.gateId)) {
      return
    }
    const work = this.deps.native
      .resolveApproval({
        workflowRunId: action.workflowRunId,
        nodeId: action.nodeId,
        decision: verdict === 'approve' ? 'approve' : 'reject',
        actorId
      })
      .then(() => {
        if (!this.closed) {
          this.deps.changed(action.workflowRunId)
        }
      })
      .catch((error) => {
        if (this.closed) {
          return
        }
        const ticket = this.deps.store.get(action.ticketId)
        if (ticket?.dispatch) {
          this.deps.tickets.post(
            ticket.dispatch.roomId,
            [],
            ticket,
            `workflow-approval-failed:${action.gateId}`,
            `工作流审批延续失败：${workflowFailureCode(error)}。请核对原运行；未自动重试模型调用。`
          )
        }
      })
      .finally(() => {
        this.running.delete(action.gateId)
      })
    this.running.set(action.gateId, work)
  }

  reconcile(): void {
    if (this.closed) {
      return
    }
    for (const ticket of this.deps.store.list()) {
      const runId =
        ticket.execution?.mode === 'workflow' ? ticket.execution.workflowRunId : undefined
      const run = runId ? this.deps.native.get(runId) : null
      if (run) {
        this.observe(ticket, run)
      }
    }
  }
}
