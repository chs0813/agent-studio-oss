import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { StudioWorkflowRunRequestSchema } from '../../shared/agent-studio/studio-workflow-execution'
import { isNativeExecutableWorkflow } from '../../shared/agent-studio/workflow-native-execution-eligibility'
import { validateWorkflowInputAgainstSchema } from '../../shared/agent-studio/workflow-variable-contract'
import type { StudioWorkflowDependencies } from './studio-workflow-dependencies'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { resolveStudioWorkflowTargets } from './studio-workflow-targets'
import { readStudioTicketDispatchTarget } from '../studio-tickets/studio-ticket-dispatch'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import {
  assertNativeDefinitionTaskConstraints,
  assertNativeWorkflowDataPlaneAvailable
} from './native-workflow-execution-policy'

/** Pure admission read. It creates no ticket, session, worktree, approval or provider turn. */
export function readStudioWorkflowAdmission(deps: StudioWorkflowDependencies, raw: unknown) {
  const request = StudioWorkflowRunRequestSchema.parse(raw)
  const ticket = deps.kernel.tickets.get(request.ticketId)
  if (!ticket) {
    throw new Error('studio_workflow_ticket_missing')
  }
  if (request.correlationId !== ticket.ticketId) {
    throw new Error('studio_workflow_ticket_correlation_required')
  }
  const execution = ticket.execution
  if (
    execution?.mode !== 'workflow' ||
    execution.workflowId !== request.workflowId ||
    execution.definitionVersion !== request.version
  ) {
    throw new Error('studio_workflow_ticket_definition_mismatch')
  }
  if (ticket.updatedAt !== request.expectedTicketUpdatedAt) {
    throw new Error('studio_workflow_ticket_changed')
  }
  if (ticket.kind !== 'work' || ticket.status !== 'open' || !ticket.dispatch) {
    throw new Error(`studio_workflow_ticket_not_ready:${ticket.waitingReason ?? ticket.status}`)
  }
  if (
    execution.workflowRunId &&
    (execution.workflowRunId !== request.workflowRunId ||
      execution.correlationId !== request.correlationId)
  ) {
    throw new Error('studio_workflow_ticket_already_bound')
  }
  if (execution.workflowRunId && deps.native.get(execution.workflowRunId)) {
    throw new Error('studio_workflow_already_started')
  }
  const owner = readStudioTicketDispatchTarget(deps, ticket)
  if (
    owner.waitingReason ||
    owner.roomId !== ticket.dispatch.roomId ||
    owner.leadAgentId !== ticket.dispatch.leadAgentId
  ) {
    throw new Error('studio_workflow_ticket_owner_unavailable')
  }
  const published = deps.kernel.getPublishedWorkflowDefinition(request.workflowId, request.version)
  if (!published) {
    throw new Error('studio_workflow_published_definition_missing')
  }
  const sourcePlan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(
    published.definition
  )
  if (published.planHash !== sourcePlan.planHash) {
    throw new Error('studio_workflow_definition_unverifiable')
  }
  const input = request.input === undefined ? execution.input : request.input
  validateWorkflowInputAgainstSchema(published.definition.inputSchema, input)
  const organization = deps.organization()
  const resolved = resolveStudioWorkflowTargets({
    definition: published.definition,
    organization,
    agents: deps.agents,
    projectId: ticket.projectId,
    projectRef: ticket.projectRef,
    assigneeAgentId: ticket.dispatch.leadAgentId,
    workspaces: ticket.workspaces
  })
  if (ticket.projectRef && !deps.native.canVerifyExecutionWorkspace()) {
    throw new Error('studio_workflow_workspace_verifier_unavailable')
  }
  if (
    execution.workflowRunId &&
    (execution.sourcePlanHash !== sourcePlan.planHash ||
      execution.executionPlanHash !== resolved.plan.planHash ||
      !isDeepStrictEqual(execution.targets, resolved.targets) ||
      !isDeepStrictEqual(execution.input, input))
  ) {
    throw new Error('studio_workflow_bound_source_changed')
  }
  const preparationIssue = deps.native.preparationIssue(
    request.workflowRunId,
    resolved.plan.planHash
  )
  if (preparationIssue) {
    throw new Error(preparationIssue)
  }
  if (!isNativeExecutableWorkflow(resolved.resolvedDefinition)) {
    throw new Error('studio_workflow_native_shape_unsupported')
  }
  const definition = adaptWorkflowV2ToV1(published.definition, resolved.plan, input)
  assertNativeDefinitionTaskConstraints(definition)
  assertNativeWorkflowDataPlaneAvailable(definition, Boolean(deps.workflowDataPlane))
  for (const target of resolved.targets) {
    const adapter = deps.adapters.get(target.provider)
    if (!adapter?.sendWithReceipt) {
      throw new Error(`studio_workflow_provider_receipt_unavailable:${target.nodeId}`)
    }
    if (!adapter.createSession) {
      throw new Error(`studio_workflow_session_creation_unavailable:${target.nodeId}`)
    }
  }
  if (
    definition.nodes.some((node) => node.kind === 'approval') &&
    (!deps.approvals.hasPolicy || !deps.approvals.hasWorkflowApprovalOwner)
  ) {
    throw new Error('studio_workflow_wp16_unavailable')
  }
  const identity = {
    request: { ...request, input },
    ticket,
    sourcePlanHash: sourcePlan.planHash,
    executionPlanHash: resolved.plan.planHash,
    directoryRevision: resolved.directoryRevision,
    targets: resolved.targets
  }
  const previewHash = `sha256:${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`
  return {
    request: { ...request, input },
    ticket,
    published,
    ...resolved,
    sourcePlanHash: sourcePlan.planHash,
    previewHash
  }
}
