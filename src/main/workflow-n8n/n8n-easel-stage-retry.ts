import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { nativeIdentitiesFromExecution, type N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { n8nNativeTaskName } from './n8n-native-task-bindings'
import { frozenN8nEaselOutput } from './n8n-easel-output-contract'
import { n8nEaselTaskPrompt } from './n8n-easel-task-inputs'
import { outputsFromN8nExecution } from './n8n-execution-outputs'

/** Restrict replay to the failed source-video stage before any consumer accepts its output. */
export async function prepareN8nEaselStageRetry(
  client: Pick<N8nEngineClient, 'getExecutionSnapshot'>,
  host: Partial<Pick<N8nNativeHost, 'retryEaselStage'>> | undefined,
  launch: N8nWorkflowLaunch | null | undefined,
  execution: N8nExecutionSnapshot
) {
  if (!launch?.inputReceipts || !launch.tasks || execution.status !== 'error') {
    return
  }
  const index = launch.tasks.findIndex((task, position) =>
    ['Read native receipt', 'Read native output', 'Native failure'].some(
      (name) =>
        n8nNativeTaskName(name, position ? task.nodeId : undefined) ===
        execution.data?.resultData.lastNodeExecuted
    )
  )
  const task = launch.tasks[index]
  if (!task) {
    return
  }
  const identities = nativeIdentitiesFromExecution(execution)
  const matches = identities.filter((identity) => identity.nodeId === task.nodeId)
  if (matches.length !== 1 || !host?.retryEaselStage) {
    throw new Error('n8n_easel_stage_retry_unverifiable')
  }
  const identity = matches[0]
  if (
    !identity ||
    identity.managedAgentId !== task.binding.managedAgentId ||
    identity.engineConnectionId !== launch.engineConnectionId ||
    identity.requestId !== 'first'
  ) {
    throw new Error('n8n_easel_stage_retry_unverifiable')
  }
  const gate = n8nNativeTaskName('Human approval', index ? task.nodeId : undefined)
  if (
    identities.some((identity) =>
      launch.tasks?.slice(index + 1).some((later) => later.nodeId === identity.nodeId)
    ) ||
    outputsFromN8nExecution(execution).some((output) => output.receipt.nodeId === task.nodeId) ||
    execution.data?.resultData.runData?.[gate]?.length
  ) {
    throw new Error('n8n_easel_stage_already_consumed')
  }
  const item = await host.retryEaselStage(
    identity,
    await n8nEaselTaskPrompt(
      { ...launch, executionId: execution.id },
      execution,
      task.nodeId,
      client
    ),
    frozenN8nEaselOutput(task.prompt, task.nodeId),
    task.binding
  )
  return item ? { item, nodeId: task.nodeId } : undefined
}
