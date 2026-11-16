import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { N8nReviewedStageContext } from './n8n-reviewed-stage-context'
import type { N8nNativeOutputReceipt } from '../../shared/workflow-n8n-execution-outputs'
import {
  buildN8nNativeAgentWorkflow,
  addN8nHumanApproval,
  type N8nBridgeCredential,
  type N8nWorkflowDraft
} from './n8n-native-task-workflow'
import { n8nNativeTaskName } from './n8n-native-task-bindings'
import { validateStudioNativeLinearFlow } from './n8n-studio-source-validation'

export { validateStudioNativeLinearFlow } from './n8n-studio-source-validation'

/** Converts ordered source stages to native n8n nodes without introducing an execution owner. */
export function convertStudioNativeLinearFlow(
  input: unknown,
  connection: { url: string; credential: N8nBridgeCredential; engineConnectionId?: string },
  reusedOutputs: readonly N8nNativeOutputReceipt[] = [],
  restoredApprovals: readonly N8nReviewedStageContext[] = []
) {
  const validated = validateStudioNativeLinearFlow(input)
  const { definition, config, sourceNodeId, sourcePlanHash, tasks, steps } = validated
  const id = `stu-${createHash('sha256')
    .update(JSON.stringify([definition.workflowId, definition.version]))
    .digest('hex')
    .slice(0, 24)}`
  let draft: N8nWorkflowDraft | undefined
  let label: string | undefined
  let previousResult: string | undefined
  let stageIndex = 0
  for (const step of steps) {
    if (step.kind === 'approval') {
      if (!draft) {
        throw new Error('n8n_studio_conversion_approval_position_unsupported')
      }
      const approved = restoredApprovals.some(
        (approval) =>
          approval.decision === 'approved' &&
          approval.receipt.nodeId === (label ?? sourceNodeId) &&
          reusedOutputs.some((receipt) => isDeepStrictEqual(receipt, approval.receipt))
      )
      if (!approved) {
        addN8nHumanApproval(draft, label, step.prompt, step.reaskPolicy)
      }
      continue
    }
    const task = step.task
    label = draft ? task.nodeId : undefined
    const fragment = buildN8nNativeAgentWorkflow({
      workflowId: id,
      title: definition.title,
      url: connection.url,
      auth: connection.credential,
      managedAgentId: task.config.target.agentId,
      prompt: task.config.promptTemplate,
      sourceNodeId: task.nodeId,
      output: task.config.output,
      reusedOutput: reusedOutputs.find((receipt) => receipt.nodeId === task.nodeId),
      ...(label ? { nodeLabel: label } : {}),
      ...(connection.engineConnectionId
        ? { engineConnectionId: connection.engineConnectionId }
        : {})
    })
    if (!draft) {
      draft = fragment
    } else {
      const start = n8nNativeTaskName('Start', label)
      fragment.nodes = fragment.nodes.filter((node) => node.name !== start)
      delete fragment.connections[start]
      for (const node of fragment.nodes) {
        node.position[0] += stageIndex * 2000
      }
      draft.nodes.push(...fragment.nodes)
      Object.assign(draft.connections, fragment.connections)
      if (!previousResult) {
        throw new Error('n8n_studio_conversion_graph_unsupported')
      }
      draft.connections[previousResult] = {
        main: [[{ node: n8nNativeTaskName('Native task identity', label), type: 'main', index: 0 }]]
      }
    }
    previousResult = n8nNativeTaskName('Native result', label)
    stageIndex++
  }
  if (!draft || new Set(draft.nodes.map((node) => node.id)).size !== draft.nodes.length) {
    throw new Error('n8n_studio_conversion_graph_unsupported')
  }
  draft.meta = {
    studioSource: {
      schemaVersion: 2,
      workflowId: definition.workflowId,
      version: definition.version,
      planHash: sourcePlanHash,
      sourceNodeId,
      outputMode: config.output.mode,
      ...(config.legacyWorkspaceId ? { workspaceId: config.legacyWorkspaceId } : {}),
      ...(tasks.length > 1
        ? {
            tasks: tasks.map((task) => ({
              nodeId: task.nodeId,
              agentId: task.config.target.agentId,
              outputMode: task.config.output.mode,
              ...(task.config.legacyWorkspaceId
                ? { workspaceId: task.config.legacyWorkspaceId }
                : {})
            }))
          }
        : {})
    }
  }
  return { draft, source: definition, sourcePlanHash, config, sourceNodeId, tasks }
}
