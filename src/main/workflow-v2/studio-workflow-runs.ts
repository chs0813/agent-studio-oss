import { isDeepStrictEqual } from 'node:util'
import {
  StudioWorkflowRunRequestSchema,
  StudioWorkflowStartRequestSchema,
  StudioWorkflowTicketRefSchema,
  type StudioWorkflowPreview,
  type StudioWorkflowStartRequest,
  type StudioWorkflowTicketOrigin
} from '../../shared/agent-studio/studio-workflow-execution'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import type {
  NativeOrchestrationWorkflowRunInput,
  NativeWorkflowExecutionWorkspace
} from './native-workflow-published-run-input'
import type { StudioWorkflowDependencies } from './studio-workflow-dependencies'
import { createStudioWorkflowTicket } from './studio-workflow-ticket'
import { readStudioWorkflowAdmission } from './studio-workflow-admission'
import { StudioWorkflowApprovalOwner } from './studio-workflow-approval-owner'
import { reportStudioWorkflowRun } from './studio-workflow-feedback'
import { workflowFailureCode } from '../workflow/workflow-data-plane-utils'
import type { StudioTicketExecutionFeedbackFacts } from '../studio-tickets/studio-ticket-feedback-observations'
import { isWorkflowTicketRun } from '../../shared/agent-studio/studio-workflow-ticket-binding'

/** Business wiring only: original tickets, directory, WP16 and native execution keep their authority. */
export class StudioWorkflowRuns {
  private readonly approvals: StudioWorkflowApprovalOwner
  private readonly starting = new Map<
    string,
    { request: StudioWorkflowStartRequest; work: Promise<WorkflowRunRecord> }
  >()
  private closed = false
  constructor(private readonly deps: StudioWorkflowDependencies) {
    this.approvals = new StudioWorkflowApprovalOwner({
      store: deps.kernel.tickets,
      tickets: deps.tickets,
      approvals: deps.approvals,
      native: deps.native,
      rooms: deps.rooms,
      changed: (runId) => this.observe(runId)
    })
  }

  close(): void {
    this.closed = true
    this.approvals.close()
  }

  createTicket(input: unknown, origin?: StudioWorkflowTicketOrigin) {
    return createStudioWorkflowTicket(this.deps, input, origin)
  }

  getTicket(input: unknown): StudioTicket | null {
    const { ticketId } = StudioWorkflowTicketRefSchema.parse(input)
    const ticket = this.deps.kernel.tickets.get(ticketId)
    return ticket?.execution?.mode === 'workflow' ? ticket : null
  }

  subscribeTickets(listener: () => void): () => void {
    return this.deps.tickets.subscribe(listener)
  }
  readTicketExecution(ticketId: string): StudioTicketExecutionFeedbackFacts | null {
    const ticket = this.deps.kernel.tickets.get(ticketId)
    if (ticket?.execution?.mode !== 'workflow' || !ticket.execution.workflowRunId) {
      return null
    }
    const run = this.deps.native.get(ticket.execution.workflowRunId)
    if (!run) {
      return null
    }
    this.requireRunBinding(ticket, run)
    const times = run.nodes
      .map((node) => this.deps.native.getNodeDispatchStartedAt(run.workflowRunId, node.nodeId))
      .filter((value): value is string => value !== null)
      .sort((left, right) => Date.parse(left) - Date.parse(right))
    return { run, ...(times[0] ? { startedAt: times[0] } : {}) }
  }

  preview(input: unknown): StudioWorkflowPreview {
    const request = StudioWorkflowRunRequestSchema.parse(input)
    try {
      const admission = readStudioWorkflowAdmission(this.deps, request)
      return {
        ready: true,
        reasons: [],
        previewHash: admission.previewHash,
        directoryRevision: admission.directoryRevision,
        targets: admission.targets
      }
    } catch (error) {
      return {
        ready: false,
        reasons: [workflowFailureCode(error)],
        previewHash: null,
        directoryRevision: this.deps.organization().directoryRevision,
        targets: []
      }
    }
  }

  ownsRun(workflowRunId: string): boolean {
    return this.deps.kernel.tickets
      .list()
      .some(
        (ticket) =>
          ticket.execution?.mode === 'workflow' && ticket.execution.workflowRunId === workflowRunId
      )
  }

  private requireRunBinding(ticket: StudioTicket, run: WorkflowRunRecord): void {
    if (!isWorkflowTicketRun(ticket, run)) {
      throw new Error('studio_workflow_run_binding_unverifiable')
    }
  }

  private replay(request: StudioWorkflowStartRequest): WorkflowRunRecord | null {
    const ticket = this.deps.kernel.tickets.get(request.ticketId)
    const execution = ticket?.execution
    if (execution?.mode !== 'workflow' || execution.workflowRunId !== request.workflowRunId) {
      return null
    }
    if (
      execution.workflowId !== request.workflowId ||
      execution.definitionVersion !== request.version ||
      execution.correlationId !== request.correlationId ||
      !isDeepStrictEqual(
        execution.input,
        request.input === undefined ? execution.input : request.input
      )
    ) {
      throw new Error('studio_workflow_run_identity_conflict')
    }
    const run = this.deps.native.get(request.workflowRunId)
    if (run && ticket) {
      this.requireRunBinding(ticket, run)
    }
    return run
  }

  start(raw: unknown): Promise<WorkflowRunRecord> {
    if (this.closed) {
      throw new Error('studio_workflow_owner_closed')
    }
    const request = StudioWorkflowStartRequestSchema.parse(raw)
    const replay = this.replay(request)
    if (replay) {
      return Promise.resolve(replay)
    }
    const pending = this.starting.get(request.ticketId)
    if (pending) {
      if (!isDeepStrictEqual(pending.request, request)) {
        throw new Error('studio_workflow_start_in_progress')
      }
      return pending.work
    }
    const work = this.startOne(request).finally(() => {
      this.starting.delete(request.ticketId)
    })
    this.starting.set(request.ticketId, { request, work })
    return work
  }

  private async startOne(request: StudioWorkflowStartRequest): Promise<WorkflowRunRecord> {
    const { previewHash, ...runRequest } = request
    const admission = readStudioWorkflowAdmission(this.deps, runRequest)
    if (previewHash !== admission.previewHash) {
      throw new Error('studio_workflow_preview_changed')
    }
    const executionWorkspaces = new Map<string, NativeWorkflowExecutionWorkspace>(
      admission.targets.map((target) => [
        target.nodeId,
        {
          workspaceId: target.workspaceId,
          cwd: target.approvedRoot,
          executionHostId: target.hostId
        }
      ])
    )
    const nativeInput: NativeOrchestrationWorkflowRunInput = {
      published: admission.published,
      plan: admission.plan,
      request: {
        workflowId: request.workflowId,
        version: request.version,
        workflowRunId: request.workflowRunId,
        correlationId: request.correlationId,
        executionAuthority: 'native_orchestration',
        ...(admission.request.input === undefined ? {} : { input: admission.request.input })
      },
      workContext: `工单：${admission.ticket.ticketId}\n目标：${admission.ticket.goal}\n验收：${admission.ticket.acceptance}`,
      ...(admission.ticket.projectRef ? { executionWorkspaces } : {})
    }
    const replay = this.replay(request)
    if (replay) {
      return replay
    }
    const bound = this.deps.kernel.tickets.update(request.ticketId, (current) => {
      if (!isDeepStrictEqual(current, admission.ticket)) {
        throw new Error('studio_workflow_ticket_changed')
      }
      return {
        ...current,
        execution: {
          mode: 'workflow',
          workflowId: request.workflowId,
          definitionVersion: request.version,
          workflowRunId: request.workflowRunId,
          correlationId: request.correlationId,
          sourcePlanHash: admission.sourcePlanHash,
          executionPlanHash: admission.plan.planHash,
          directoryRevision: admission.directoryRevision,
          targets: admission.targets,
          ...(admission.request.input === undefined ? {} : { input: admission.request.input })
        },
        updatedAt: (this.deps.now?.() ?? new Date()).toISOString()
      }
    })
    const current = readStudioWorkflowAdmission(this.deps, {
      ...runRequest,
      expectedTicketUpdatedAt: bound.updatedAt
    })
    if (
      current.plan.planHash !== admission.plan.planHash ||
      !isDeepStrictEqual(current.targets, admission.targets)
    ) {
      throw new Error('studio_workflow_target_changed')
    }
    // Persist the run identity before any native creation RPC. An uncertain response cannot
    // be retried under a fresh run ID and silently create a second conversation.
    const boundRequest = { ...runRequest, expectedTicketUpdatedAt: bound.updatedAt }
    const assertCurrent = () => {
      if (
        this.closed ||
        readStudioWorkflowAdmission(this.deps, boundRequest).previewHash !== current.previewHash
      ) {
        throw new Error('studio_workflow_preview_changed')
      }
    }
    const targets = await this.deps.native.prepareTargets(nativeInput, assertCurrent)
    assertCurrent()
    for (const target of admission.targets) {
      const actual = targets.get(target.nodeId)
      if (
        actual?.target_agent_id !== target.agentId ||
        actual.provider !== target.provider ||
        actual.execution_host_id !== target.hostId ||
        actual.approved_root !== target.approvedRoot
      ) {
        throw new Error('studio_workflow_target_changed')
      }
    }
    const run = this.deps.native.start(nativeInput, targets)
    this.observe(run.workflowRunId)
    return run
  }

  observe(workflowRunId: string): void {
    if (this.closed) {
      return
    }
    const run = this.deps.native.get(workflowRunId)
    if (!run) {
      return
    }
    const ticket = this.deps.kernel.tickets
      .list()
      .find(
        (entry) =>
          entry.execution?.mode === 'workflow' && entry.execution.workflowRunId === workflowRunId
      )
    if (!ticket) {
      return
    }
    this.requireRunBinding(ticket, run)
    reportStudioWorkflowRun(this.deps, ticket, run)
    this.approvals.observe(ticket, run)
    this.deps.tickets.feedback?.reconcile()
  }

  reconcile(): void {
    if (this.closed) {
      return
    }
    for (const ticket of this.deps.kernel.tickets.list()) {
      if (ticket.execution?.mode === 'workflow' && ticket.execution.workflowRunId) {
        try {
          this.observe(ticket.execution.workflowRunId)
        } catch (error) {
          console.warn('[workflow] ticket reference unavailable', {
            ticketId: ticket.ticketId,
            reason: workflowFailureCode(error)
          })
        }
      }
    }
  }
}
