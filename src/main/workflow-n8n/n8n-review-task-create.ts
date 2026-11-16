import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { N8nReviewTaskCreateSchema } from '../../shared/workflow-n8n-review-task'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import { prepareReviewIntentPlan } from '../workflow/workflow-review-intent-policy'
import {
  buildN8nReviewTaskDefinition,
  hashN8nReviewTaskDefinition
} from './n8n-review-task-definition'
import {
  resolveN8nReviewTaskGrant,
  type N8nReviewTaskAgentAdmission
} from './n8n-review-task-admission'
import { prepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'

/** Existing project + grant intake; ticket appointment admission is deliberately separate. */
export async function createN8nReviewTask(
  deps: N8nReviewTaskDependencies,
  input: unknown,
  admission: N8nReviewTaskAgentAdmission | undefined,
  notify: (intent: WorkflowReviewDispatchIntent) => Promise<void>
) {
  admission?.assertCurrent()
  const request = N8nReviewTaskCreateSchema.parse(input)
  const project = deps.listProjects().find((p) => p.id === request.projectId)
  if (!project) {
    throw new Error('n8n_review_project_not_found')
  }
  const room = deps.room()
  const members = room.repository.listMembers(request.roomId)
  const agents = deps.agents.getManagedAgentInstances()
  const resolve = (id: string) => {
    const agent = agents.find((a) => a.id === id)
    if (!agent || !members.some((m) => m.agentId === id && m.status === 'active')) {
      throw new Error('n8n_review_member_unavailable')
    }
    return agent
  }
  const coordinator = resolve(request.coordinatorAgentId)
  if (!deps.supportsCoordinatorTools(coordinator)) {
    throw new Error('n8n_review_coordinator_tools_unavailable')
  }
  const participant = room.reviewParticipant(request.roomId, coordinator.id)
  const key = createHash('sha256').update(request.idempotencyKey).digest('hex')
  const intentId = `n8n-review-task:${key}`
  const existing = deps.kernel.getWorkflowReviewIntent(intentId)
  if (existing && admission) {
    if (
      !isDeepStrictEqual(existing.organizationTask, admission.evidence) ||
      existing.coordinator.roomBinding.agentId !== request.coordinatorAgentId ||
      existing.roomId !== request.roomId
    ) {
      throw new Error('n8n_review_task_conflict')
    }
    admission.assertCurrent()
    return existing
  }
  if (!existing && coordinator.disabled) {
    throw new Error('managed_agent_disabled')
  }
  const resolveTaskAgent = (id: string) => {
    const agent = resolve(id)
    if (!existing && agent.disabled) {
      throw new Error('managed_agent_disabled')
    }
    const retained = existing?.n8nTask?.definition.nodes.every(
      (node) => node.task && node.task.nativeSessionMode === undefined
    )
    if (!retained && !deps.supportsIndependentTasks(agent)) {
      throw new Error('n8n_review_native_creation_unavailable')
    }
    return agent
  }
  const sourceDefinition = buildN8nReviewTaskDefinition({
    ...request,
    workflowId: intentId,
    retainedDefinition: existing?.n8nTask?.definition,
    executor: resolveTaskAgent(request.executorAgentId),
    reviewer: resolveTaskAgent(request.reviewerAgentId)
  })
  await deps.authority.assertAdmissionAvailable?.()
  const { definition, selection } = await prepareN8nReviewTaskWorkspaces({
    request,
    projectPolicy: project.taskWorkspacePolicy,
    existing,
    definition: sourceDefinition,
    resolve: deps.resolveExecutionWorkspace,
    allocate: deps.prepareTaskWorkspaces
  })
  const intent = {
    schemaVersion: 1 as const,
    intentId,
    contractId: `n8n-review-contract:${key}`,
    round: 0,
    workflowId: intentId,
    definitionVersion: 1,
    executionPlanHash: hashN8nReviewTaskDefinition(definition),
    correlationId: intentId,
    roomId: request.roomId,
    coordinator: participant,
    executorAgentId: request.executorAgentId,
    reviewerAgentId: request.reviewerAgentId,
    maxRework: request.maxRework,
    ...(admission ? { organizationTask: admission.evidence } : {}),
    idempotencyKey: intentId,
    createdAt: existing?.createdAt ?? (deps.now?.() ?? new Date()).toISOString(),
    n8nTask: {
      projectId: request.projectId,
      definition,
      ...(!existing || existing.n8nTask?.workspaceSelection
        ? { workspaceSelection: selection }
        : {}),
      coordinatorGrantId: existing?.n8nTask?.coordinatorGrantId
    }
  }
  if (
    existing &&
    (!isDeepStrictEqual(existing.n8nTask?.definition, definition) ||
      existing.n8nTask?.projectId !== request.projectId ||
      existing.roomId !== request.roomId ||
      !isDeepStrictEqual(existing.coordinator, participant) ||
      existing.maxRework !== request.maxRework)
  ) {
    throw new Error('n8n_review_task_conflict')
  }
  prepareReviewIntentPlan(intent, deps.kernel, deps.agents)
  const grant = resolveN8nReviewTaskGrant({ room, request, existing, intentId, admission })
  intent.n8nTask.coordinatorGrantId = grant.grantId
  admission?.assertCurrent()
  const saved = deps.dispatcher.prepare(intent).intent
  deps.onFeedbackPending?.()
  await notify(saved)
  return saved
}
