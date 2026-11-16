import type { N8nReviewLaunch } from './n8n-review-launch-types'
import { N8nReviewNativeAdmissionSchema } from './n8n-review-native-admission-types'
import type { N8nAgentTaskSubmission } from './n8n-native-agent-task'
import type { N8nReviewExecutionReader } from './n8n-review-execution-reader'
import { formatPromptValue, parseBinding } from '../workflow/workflow-data-plane-utils'
import { workflowPromptHash, workflowPromptInput } from '../workflow/workflow-prompt-evidence'
import type { WorkflowPromptInput } from '../../shared/agent-studio/workflow-input-receipt'

export function admitN8nReviewPrompt(
  launch: N8nReviewLaunch,
  request: N8nAgentTaskSubmission,
  reader: N8nReviewExecutionReader
) {
  const target = launch.targets.find((entry) => entry.nodeId === request.nodeId)
  const task = launch.definition.nodes.find((entry) => entry.id === request.nodeId)?.task
  if (
    !target ||
    !task ||
    target.binding.managedAgentId !== request.managedAgentId ||
    request.requestId !== 'first'
  ) {
    throw new Error('n8n_review_target_mismatch')
  }
  const entries = Object.entries(task.bindings ?? {})
  const entry = entries[0]
  if (entries.length !== 1 || !entry) {
    throw new Error('n8n_review_task_binding_unsupported')
  }
  const [name, binding] = entry
  const inputs: WorkflowPromptInput[] = []
  let replacement: string
  if (target.role === 'executor') {
    replacement = JSON.stringify(launch.roundInput)
  } else {
    const reference = parseBinding(binding)
    const run = reader.get(launch.workflowRunId)
    const source = run?.nodes.find(
      (node) => reference.kind === 'node_output' && node.nodeId === reference.nodeId
    )
    const value = source?.valueRefs?.[0]
    if (!run || source?.status !== 'completed' || value?.kind !== 'inline_json') {
      throw new Error('n8n_review_draft_unverifiable')
    }
    const evidence = workflowPromptInput(name, reference, value.value, run)
    if (!evidence) {
      throw new Error('n8n_review_draft_unverifiable')
    }
    inputs.push(evidence)
    replacement = formatPromptValue(value.value)
  }
  const prompt = task.prompt.split(`{{${name}}}`).join(replacement)
  if (request.text !== prompt) {
    throw new Error('n8n_review_prompt_mismatch')
  }
  return N8nReviewNativeAdmissionSchema.parse({
    workflowRunId: launch.workflowRunId,
    binding: target.binding,
    ...(target.sessionCreation?.state === 'ready' ? { isolatedSession: true as const } : {}),
    authority: target.authority,
    resolvedPrompt: { prompt, promptSha256: workflowPromptHash(prompt), inputs },
    output: task.output
  })
}
