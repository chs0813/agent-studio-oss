import { z } from 'zod'
import { WorkflowTaskOutputSchema } from '../../shared/agent-studio/workflow-types'
import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import {
  EASEL_SOURCE_VIDEO_TEMPLATE_ID,
  easelVideoStages
} from '../../shared/media/easel-source-video-pipeline'

const taskConfig = z
  .object({
    target: z
      .object({ mode: z.literal('fixed_agent'), agentId: z.string().min(1).max(200) })
      .strict(),
    promptTemplate: z.string().trim().min(1).max(100_000),
    bindings: z.object({}).strict(),
    output: WorkflowTaskOutputSchema,
    retryPolicy: z.object({ maxAttempts: z.literal(1), backoff: z.literal('none') }).strict(),
    legacyWorkspaceId: z.string().min(1).max(200).optional()
  })
  .strict()
export type N8nStudioSourceTask = { nodeId: string; config: z.infer<typeof taskConfig> }
type SourceStep =
  | { kind: 'task'; task: N8nStudioSourceTask }
  | { kind: 'approval'; nodeId: string; prompt: string; reaskPolicy?: 'design' | 'preview' }

/** The retained compiler validates source semantics; n8n remains the sole DAG executor. */
export function validateStudioNativeLinearFlow(input: unknown) {
  const definition = WorkflowDefinitionV2Schema.parse(input)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  const start = definition.nodes.find((node) => node.type === 'start')
  const end = definition.nodes.find((node) => node.type === 'end')
  if (!start || !end || definition.edges.length !== definition.nodes.length - 1) {
    throw new Error('n8n_studio_conversion_graph_unsupported')
  }
  if (Object.keys(start.config).length || Object.keys(end.config).length) {
    throw new Error('n8n_studio_conversion_boundary_config_unsupported')
  }
  const steps: SourceStep[] = []
  const tasks: N8nStudioSourceTask[] = []
  const visited = new Set([start.id])
  let current = start
  while (current.id !== end.id) {
    const port =
      current.type === 'start' ? 'output' : current.type === 'approval' ? 'approved' : 'result'
    const outgoing = definition.edges.filter((edge) => edge.source.nodeId === current.id)
    const edge = outgoing[0]
    const next = edge && definition.nodes.find((node) => node.id === edge.target.nodeId)
    if (
      outgoing.length !== 1 ||
      !edge ||
      edge.source.port !== port ||
      edge.target.port !== 'input' ||
      !next ||
      visited.has(next.id)
    ) {
      throw new Error('n8n_studio_conversion_edges_unsupported')
    }
    visited.add(next.id)
    if (next.type === 'agent_task') {
      const parsed = taskConfig.safeParse(next.config)
      if (!parsed.success) {
        throw new Error(`n8n_studio_conversion_task_config_unsupported:${next.id}`)
      }
      const task = { nodeId: next.id, config: parsed.data }
      tasks.push(task)
      steps.push({ kind: 'task', task })
    } else if (next.type === 'approval') {
      if (steps.at(-1)?.kind !== 'task') {
        throw new Error('n8n_studio_conversion_approval_position_unsupported')
      }
      if (next.config.expiresInMs !== undefined) {
        throw new Error('n8n_studio_conversion_approval_expiry_unsupported')
      }
      steps.push({
        kind: 'approval',
        nodeId: next.id,
        prompt: z.string().parse(next.config.prompt),
        ...(definition.sourceTemplateId === EASEL_SOURCE_VIDEO_TEMPLATE_ID
          ? { reaskPolicy: next.id === 'checkpoint-1' ? ('design' as const) : ('preview' as const) }
          : {})
      })
    } else if (next.id !== end.id) {
      throw new Error('n8n_studio_conversion_graph_unsupported')
    }
    current = next
  }
  const first = tasks[0]
  if (!first || visited.size !== definition.nodes.length) {
    throw new Error('n8n_studio_conversion_graph_unsupported')
  }
  if (definition.sourceTemplateId === EASEL_SOURCE_VIDEO_TEMPLATE_ID) {
    const expected = easelVideoStages.flatMap((stage) =>
      stage === 'design-table'
        ? [stage, 'checkpoint-1']
        : stage === 'preview'
          ? [stage, 'checkpoint-2']
          : [stage]
    )
    if (
      JSON.stringify(
        steps.map((step) => `${step.kind}:${step.kind === 'task' ? step.task.nodeId : step.nodeId}`)
      ) !==
      JSON.stringify(
        expected.map(
          (nodeId) => `${nodeId.startsWith('checkpoint-') ? 'approval' : 'task'}:${nodeId}`
        )
      )
    ) {
      throw new Error('n8n_easel_original_checkpoints_required')
    }
  }
  return {
    definition,
    steps,
    tasks,
    config: first.config,
    sourceNodeId: first.nodeId,
    sourcePlanHash: plan.planHash
  }
}
