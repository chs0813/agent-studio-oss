import { createHash } from 'node:crypto'
import { TicketMemberTaskCreateSchema } from '../../shared/studio-ticket-member-task'
import { admitTicketMemberTask } from '../studio-tickets/studio-ticket-member-admission'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { TicketTaskHost } from '../workflow/workflow-review-ticket-dispatch'
import {
  buildN8nReviewTaskDefinition,
  hashN8nReviewTaskDefinition
} from './n8n-review-task-definition'
import { prepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'

export function ticketTaskAdmission(
  deps: N8nReviewTaskDependencies,
  request: { ticketId: string; executorRoleId: string; reviewerRoleId?: string },
  host: TicketTaskHost
) {
  host.assertCurrent()
  if (!deps.organization) {
    throw new Error('studio_task_organization_unavailable')
  }
  return admitTicketMemberTask({
    ticket: deps.kernel.tickets.get(request.ticketId),
    organization: deps.organization(),
    callerAgentId: host.authorization.agentId,
    executorRoleId: request.executorRoleId,
    reviewerRoleId: request.reviewerRoleId
  })
}

/** Ticket-backed tasks use the same native intent, graph, workspace selector and launch. */
export async function createTicketMemberTask(
  deps: N8nReviewTaskDependencies,
  input: unknown,
  host: TicketTaskHost
) {
  const request = TicketMemberTaskCreateSchema.parse(input)
  const admission = ticketTaskAdmission(deps, request, host)
  const assertCurrent = () => {
    ticketTaskAdmission(deps, request, host)
  }
  const mode = request.reviewerRoleId ? ('native_review' as const) : ('lead_review' as const)
  const hash = (value: string) => createHash('sha256').update(value).digest('hex')
  const key = hash(`${request.ticketId}:${host.authorization.agentId}:${request.idempotencyKey}`)
  const intentId = `ticket-task:${key}`
  const existing = deps.kernel.getWorkflowReviewIntent(intentId)
  const requestHash = `sha256:${hash(JSON.stringify(request))}`
  if (existing) {
    if (existing.ticketTask?.requestHash !== requestHash) {
      throw new Error('studio_task_idempotency_conflict')
    }
    if (existing.status === 'pending') {
      await deps.dispatcher.dispatchTicket({ intentId, ...host, assertCurrent })
    }
    return deps.kernel.getWorkflowReviewIntent(intentId)!
  }
  const agents = deps.agents.getManagedAgentInstances()
  const resolve = (id: string) => {
    const agent = agents.find((entry) => entry.id === id && !entry.disabled)
    if (!agent) {
      throw new Error('studio_task_agent_unavailable')
    }
    return agent
  }
  const executor = resolve(admission.executorAgentId)
  const reviewer = resolve(admission.reviewerAgentId)
  for (const agent of mode === 'lead_review' ? [executor] : [executor, reviewer]) {
    if (!deps.supportsIndependentTasks(agent)) {
      throw new Error('n8n_review_native_creation_unavailable')
    }
  }
  const participant = deps
    .room()
    .reviewParticipant(host.authorization.roomId, host.authorization.agentId)
  if (
    participant.sessionId !== host.authorization.sessionId ||
    participant.roomBinding?.claimId !== host.authorization.claimId ||
    participant.roomBinding?.ownerRef !== host.authorization.ownerRef
  ) {
    throw new Error('studio_task_caller_changed')
  }
  const execution =
    admission.ticket.workspaces?.find((ref) => ref.execution?.agentId === executor.id) ??
    admission.ticket.workspaces?.find(
      (ref) => ref.execution?.agentId === host.authorization.agentId
    ) ??
    // Project-less tickets: the ticket directory is the shared, verifiable output root.
    admission.ticket.workspaces?.find((ref) => !ref.execution && ref.hostId === 'local')
  const workspaceRequest = execution
    ? { executorWorkspaceId: execution.workspaceId, reviewerWorkspaceId: execution.workspaceId }
    : {}
  const source = buildN8nReviewTaskDefinition({
    ...request,
    ...workspaceRequest,
    workflowId: intentId,
    executor,
    reviewer,
    reviewMode: mode
  })
  const { definition, selection } = await prepareN8nReviewTaskWorkspaces({
    request: workspaceRequest,
    definition: source,
    ...(mode === 'lead_review' ? { reviewMode: mode } : {}),
    resolve: deps.resolveExecutionWorkspace,
    allocate: deps.prepareTaskWorkspaces
  })
  await deps.authority.assertAdmissionAvailable?.()
  assertCurrent()
  const now = (deps.now?.() ?? new Date()).toISOString()
  const saved = deps.dispatcher.prepare({
    schemaVersion: 1,
    intentId,
    contractId: `ticket-member:${key}`,
    round: 0,
    workflowId: intentId,
    definitionVersion: 1,
    executionPlanHash: hashN8nReviewTaskDefinition(definition),
    correlationId: intentId,
    roomId: host.authorization.roomId,
    coordinator: participant,
    executorAgentId: executor.id,
    reviewerAgentId: reviewer.id,
    maxRework: request.maxRework,
    ticketTask: {
      ticketId: request.ticketId,
      unitId: admission.unitId,
      mode,
      executorRoleId: request.executorRoleId,
      ...(request.reviewerRoleId ? { reviewerRoleId: request.reviewerRoleId } : {}),
      requestHash
    },
    n8nTask: { projectId: admission.ticket.projectId, definition, workspaceSelection: selection },
    idempotencyKey: intentId,
    createdAt: now
  }).intent
  deps.kernel.tickets.update(request.ticketId, (ticket) => {
    assertCurrent()
    return ticket.taskContractIds.includes(saved.contractId)
      ? ticket
      : {
          ...ticket,
          taskContractIds: [...ticket.taskContractIds, saved.contractId],
          updatedAt: now
        }
  })
  deps.kernel.updateTicketMemberTaskState(intentId, { phase: 'running' }, now)
  await deps.dispatcher.dispatchTicket({ intentId, ...host, assertCurrent })
  return deps.kernel.getWorkflowReviewIntent(intentId)!
}
