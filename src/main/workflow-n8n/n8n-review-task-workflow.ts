import { z } from 'zod'
import {
  WorkflowTaskSpecSchema,
  type WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'
import { WorkflowReviewRoundInputSchema } from '../../shared/agent-studio/workflow-review-round-input'
import {
  buildN8nNativeAgentWorkflow,
  type N8nBridgeCredential,
  type N8nWorkflowDraft
} from './n8n-native-task-workflow'

const bindingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review_round_input') }).strict(),
  z
    .object({
      kind: z.literal('node_output'),
      nodeId: z.string().min(1),
      port: z.literal('result')
    })
    .strict()
])
type ReviewNode = { nodeId: string; task: WorkflowTaskSpec }
type Options = {
  url: string
  credential: N8nBridgeCredential
  engineConnectionId: string
  workflowId: string
  title: string
  executor: ReviewNode
  roundInput: unknown
  reviewOrigin?: { intentId: string; workflowRunId: string }
} & (
  | { reviewMode: 'lead_review'; reviewer?: never }
  | { reviewMode?: undefined; reviewer: ReviewNode }
)

function taskBinding(node: ReviewNode, kind: 'review_round_input' | 'node_output') {
  const task = WorkflowTaskSpecSchema.parse(node.task)
  const entries = Object.entries(task.bindings ?? {})
  const entry = entries[0]
  if (
    task.maxAttempts !== 1 ||
    task.output?.mode !== 'structured' ||
    !task.output.schema ||
    entries.length !== 1 ||
    !entry
  ) {
    throw new Error('n8n_review_task_unsupported')
  }
  const binding = bindingSchema.parse(entry[1])
  const token = `{{${entry[0]}}}`
  if (
    binding.kind !== kind ||
    !task.prompt.includes(token) ||
    task.prompt.split(token).join('').includes('{{')
  ) {
    throw new Error('n8n_review_task_binding_unsupported')
  }
  return { task, binding, bindingName: entry[0], token }
}

/** Two native task groups in the original engine; the bridge keeps task/output ownership. */
export function buildN8nReviewTaskWorkflow(options: Options): N8nWorkflowDraft {
  const roundInput = WorkflowReviewRoundInputSchema.parse(options.roundInput)
  const executor = taskBinding(options.executor, 'review_round_input')
  const common = {
    url: options.url,
    auth: options.credential,
    engineConnectionId: options.engineConnectionId,
    workflowId: options.workflowId,
    title: options.title,
    reviewOrigin: options.reviewOrigin
  }
  const producer = buildN8nNativeAgentWorkflow({
    ...common,
    managedAgentId: executor.task.targetAgentId,
    sourceNodeId: options.executor.nodeId,
    nodeLabel: 'Executor',
    prompt: executor.task.prompt.split(executor.token).join(JSON.stringify(roundInput)),
    output: executor.task.output
  })
  if (options.reviewMode === 'lead_review') {
    return producer
  }
  const reviewer = taskBinding(options.reviewer, 'node_output')
  if (
    executor.task.targetAgentId === reviewer.task.targetAgentId ||
    options.executor.nodeId === options.reviewer.nodeId
  ) {
    throw new Error('n8n_review_roles_not_distinct')
  }
  if (
    reviewer.binding.kind !== 'node_output' ||
    reviewer.binding.nodeId !== options.executor.nodeId
  ) {
    throw new Error('n8n_review_draft_binding_unsupported')
  }
  const consumer = buildN8nNativeAgentWorkflow({
    ...common,
    managedAgentId: reviewer.task.targetAgentId,
    sourceNodeId: options.reviewer.nodeId,
    nodeLabel: 'Reviewer',
    prompt: reviewer.task.prompt,
    output: reviewer.task.output,
    outputBinding: { bindingName: reviewer.bindingName, outputNode: 'Executor: Read native output' }
  })
  const { ['Reviewer: Start']: removedStart, ...consumerConnections } = consumer.connections
  if (!removedStart) {
    throw new Error('n8n_review_start_missing')
  }
  return {
    ...producer,
    nodes: [
      ...producer.nodes,
      ...consumer.nodes.filter((node) => node.type !== 'n8n-nodes-base.manualTrigger')
    ],
    connections: {
      ...producer.connections,
      ...consumerConnections,
      'Executor: Native result': {
        main: [[{ node: 'Reviewer: Native task identity', type: 'main', index: 0 }]]
      }
    }
  }
}
