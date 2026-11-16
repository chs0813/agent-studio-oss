import type { N8nLaunchJournal } from '../collaboration-kernel/n8n-launch-journal'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import type { N8nAgentTaskIdentity } from './n8n-native-agent-task'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { n8nWorkflowOrigin } from './n8n-workflow-trigger'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'

type Client = Pick<N8nEngineClient, 'getExecution' | 'getExecutionSnapshot'>

export async function assertN8nExecutionLineage(
  client: Pick<Client, 'getExecution'>,
  execution: N8nExecutionSnapshot,
  originalId: string
) {
  let current = N8nExecutionSummarySchema.parse(execution)
  const seen = new Set<string>()
  // Only follow bounded native retry links within the same workflow.
  for (let step = 0; step < 32; step++) {
    if (current.id === originalId) {
      return
    }
    if (!current.retryOf || seen.has(current.id)) {
      break
    }
    seen.add(current.id)
    const parent = await client.getExecution(current.retryOf)
    if (parent.workflowId !== execution.workflowId) {
      break
    }
    current = parent
  }
  throw new Error('n8n_native_task_execution_identity_unverifiable')
}

export function n8nLaunchForExecution(
  journal: N8nLaunchJournal<N8nWorkflowLaunch> | undefined,
  execution: N8nExecutionSnapshot
) {
  const origin = n8nWorkflowOrigin(execution)
  const launch = origin && journal?.get(origin.workflowRunId)
  if (!launch) {
    return null
  }
  return launch
}

export async function assertN8nWorkflowReadLineage(
  client: Client,
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot
) {
  if (!launch.executionId) {
    throw new Error('n8n_workflow_execution_unverifiable')
  }
  if (execution.id === launch.executionId) {
    return
  }
  try {
    await assertN8nExecutionLineage(client, execution, launch.executionId)
    return
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== 'n8n_native_task_execution_identity_unverifiable'
    ) {
      throw error
    }
  }
  // Historical pages may read an ancestor, but cannot move the current launch backwards.
  const current = await client.getExecutionSnapshot(launch.executionId)
  await assertN8nWorkflowRetryOrigin(client, launch, current)
  await assertN8nExecutionLineage(client, current, execution.id)
}

export function n8nReusedOutputIdentity(
  launch: N8nWorkflowLaunch | null,
  identity: N8nAgentTaskIdentity
) {
  return launch?.reusedOutputs?.find(
    (receipt) =>
      receipt.executionId === identity.executionId &&
      receipt.nodeId === identity.nodeId &&
      receipt.resultRef.kind === 'provider_message' &&
      receipt.resultRef.ownerAgentId === identity.managedAgentId &&
      identity.engineConnectionId === launch.engineConnectionId &&
      identity.requestId === 'first'
  )
}

export async function bindN8nWorkflowRetry(
  journal: N8nLaunchJournal<N8nWorkflowLaunch>,
  client: Pick<Client, 'getExecutionSnapshot'>,
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot
) {
  await assertN8nWorkflowRetryOrigin(client, launch, execution)
  if (launch.executionId && launch.executionId !== execution.id) {
    await assertN8nExecutionLineage(
      { getExecution: (id) => client.getExecutionSnapshot(id) },
      execution,
      launch.executionId
    )
  }
  return journal.update(launch.workflowRunId, (current) => {
    if (
      !current ||
      (current.executionId !== launch.executionId && current.executionId !== execution.id)
    ) {
      throw new Error('n8n_workflow_execution_mismatch')
    }
    return { ...current, executionId: execution.id }
  })
}
