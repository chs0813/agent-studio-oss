import type { NativeWorkflowNodeExecution } from '../workflow-v2/native-workflow-execution-binding-repository'
import type { WorkflowReviewDispatchIntentCreate } from '../../shared/agent-studio/workflow-review-intent'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type {
  WorkflowDefinitionV2Record,
  WorkflowExecutionPlan
} from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowDefinition } from '../../shared/agent-studio/workflow-types'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import { hashN8nReviewTaskDefinition } from '../workflow-n8n/n8n-review-task-definition'
import { adaptWorkflowV2ToV1 } from '../workflow-v2/workflow-v2-runtime-adapter'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function prepareReviewIntentPlan(
  intent: WorkflowReviewDispatchIntentCreate,
  kernel: CollaborationKernelRepository,
  agents: ManagedAgentSource
) {
  const prepared = readReviewPlan(intent, kernel)
  const definition =
    'definition' in prepared
      ? prepared.definition
      : adaptWorkflowV2ToV1(prepared.published.definition, prepared.plan)
  const taskNodes = definition.nodes.filter((node) => node.task)
  const leadReview = intent.ticketTask?.mode === 'lead_review'
  const expectedNodes = leadReview ? 1 : 2
  if (taskNodes.length !== expectedNodes || definition.nodes.length !== expectedNodes) {
    throw new Error('room_review_graph_denied')
  }
  const executor = taskNodes[0]!
  const reviewer = taskNodes[1]!
  if (
    !executor.task ||
    executor.task.targetAgentId !== intent.executorAgentId ||
    executor.dependsOn.length !== 0 ||
    executor.task.maxAttempts !== 1 ||
    executor.task.output?.mode !== 'structured' ||
    !isReviewRoundInputBinding(executor.task)
  ) {
    throw new Error('room_review_graph_denied')
  }
  if (!leadReview) {
    if (
      !reviewer?.task ||
      reviewer.task.targetAgentId !== intent.reviewerAgentId ||
      reviewer.dependsOn.length !== 1 ||
      reviewer.dependsOn[0] !== executor.id ||
      reviewer.task.maxAttempts !== 1 ||
      reviewer.task.output?.mode !== 'structured' ||
      !isReviewVerdictSchema(reviewer.task.output.schema)
    ) {
      throw new Error('room_review_graph_denied')
    }
    const bindings = Object.entries(reviewer.task.bindings ?? {})
    const binding = bindings[0]?.[1]
    if (
      bindings.length !== 1 ||
      !isRecord(binding) ||
      binding.kind !== 'node_output' ||
      binding.nodeId !== executor.id ||
      binding.port !== 'result' ||
      binding.path !== undefined ||
      !reviewer.task.prompt.includes(`{{${bindings[0]![0]}}}`) ||
      reviewer.task.prompt.split(`{{${bindings[0]![0]}}}`).join('').includes('{{')
    ) {
      throw new Error('room_review_draft_binding_denied')
    }
  }
  const managed = agents.getManagedAgentInstances()
  const coordinator = managed.find((agent) => agent.id === intent.coordinator.roomBinding?.agentId)
  if (!coordinator || coordinator.system !== intent.coordinator.systemId) {
    throw new Error('room_review_coordinator_denied')
  }
  const sessions = [intent.coordinator.sessionId]
  const systems = new Set<string>([intent.coordinator.systemId])
  const admittedTargets = new Map<string, NativeWorkflowNodeExecution>()
  for (const node of taskNodes) {
    const task = node.task!
    const agent = managed.find((entry) => entry.id === task.targetAgentId)
    const binding = agent && nativeSessionBindingForManagedAgent(agent, agents)
    if (
      !agent ||
      !binding ||
      (agent.workspaceId !== task.workspaceId &&
        !(intent.n8nTask && task.nativeSessionMode === 'isolated')) ||
      (agent.system === 'codex' && agent.providerSessionLifecycle !== 'durable')
    ) {
      throw new Error('room_review_target_session_unavailable')
    }
    admittedTargets.set(node.id, {
      target_agent_id: agent.id,
      provider: binding.agent,
      provider_session_id: binding.sessionId
    })
    sessions.push(binding.sessionId)
    systems.add(binding.agent)
  }
  if (new Set(sessions).size !== expectedNodes + 1 || (!intent.n8nTask && systems.size < 2)) {
    throw new Error('room_review_independent_sessions_required')
  }
  return { ...prepared, admittedTargets }
}

/**
 * The executor carries exactly one round-scoped input binding, referenced once in its prompt.
 *
 * Why the executor is required to bind rather than allowed to be binding-free: a rework round
 * executes the same frozen definition as round 0, so the only channel through which round N's
 * bound predecessor can reach the executor is a binding the frozen graph already declares. The
 * value itself is supplied from outside the run (see `WorkflowReviewRoundInput`), and round 0
 * resolves the neutral value — but the *binding* must be present or no round could ever be fed.
 */
function isReviewRoundInputBinding(task: {
  bindings?: Record<string, unknown>
  prompt: string
}): boolean {
  const bindings = Object.entries(task.bindings ?? {})
  const entry = bindings[0]
  if (bindings.length !== 1 || !entry) {
    return false
  }
  const [name, binding] = entry
  const token = `{{${name}}}`
  return (
    isRecord(binding) &&
    binding.kind === 'review_round_input' &&
    task.prompt.includes(token) &&
    !task.prompt.split(token).join('').includes('{{')
  )
}

function isReviewVerdictSchema(schema: Record<string, unknown> | undefined): boolean {
  const required = schema?.required
  return (
    schema?.type === 'object' &&
    Array.isArray(required) &&
    required.includes('decision') &&
    required.includes('receivedDraft')
  )
}

function readReviewPlan(
  intent: WorkflowReviewDispatchIntentCreate,
  kernel: CollaborationKernelRepository
):
  | { definition: WorkflowDefinition; planHash: string }
  | { published: WorkflowDefinitionV2Record; plan: WorkflowExecutionPlan } {
  if (intent.n8nTask) {
    const definition = intent.n8nTask.definition
    if (
      definition.workflowId !== intent.workflowId ||
      intent.definitionVersion !== 1 ||
      hashN8nReviewTaskDefinition(definition) !== intent.executionPlanHash
    ) {
      throw new Error('room_review_plan_denied')
    }
    return { definition, planHash: intent.executionPlanHash }
  }
  const published = kernel.getPublishedWorkflowDefinition(
    intent.workflowId,
    intent.definitionVersion
  )
  if (!published || published.planHash !== intent.executionPlanHash) {
    throw new Error('room_review_plan_denied')
  }
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(
    published.definition
  )
  if (plan.planHash !== intent.executionPlanHash) {
    throw new Error('room_review_plan_denied')
  }
  return { published, plan }
}
