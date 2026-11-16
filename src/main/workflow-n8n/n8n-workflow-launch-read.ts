import type { N8nLaunchJournal } from '../collaboration-kernel/n8n-launch-journal'
import {
  N8nWorkflowLaunchScopeSchema,
  type N8nWorkflowLaunchRef
} from '../../shared/workflow-n8n-launch'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import {
  assertN8nWorkflowLaunchScope,
  type N8nWorkflowLaunchConnection
} from './n8n-workflow-launch-transport'
import { assertN8nWorkflowOrigin } from './n8n-workflow-trigger'

/** Original read and lineage checks; it never prepares a callback listener. */
export async function readN8nWorkflowLaunch(input: {
  request: unknown
  journal: N8nLaunchJournal<N8nWorkflowLaunch>
  connection: N8nWorkflowLaunchConnection
  bind: (launch: N8nWorkflowLaunch, executionId: string) => Promise<unknown>
}): Promise<N8nWorkflowLaunchRef | null> {
  const scope = (connectionId: string, engineConnectionId?: string) =>
    assertN8nWorkflowLaunchScope(input.connection, connectionId, engineConnectionId)
  const request = N8nWorkflowLaunchScopeSchema.parse(input.request)
  await scope(request.connectionId)
  const launch = input.journal.get(request.workflowRunId)
  if (!launch) {
    return null
  }
  await scope(launch.connectionId, launch.engineConnectionId)
  if (launch.executionId) {
    await input.bind(launch, launch.executionId)
  } else if (launch.triggerRequestedAt && launch.engineWorkflow) {
    const client = input.connection.client()
    const page = await client.listExecutions({
      workflowId: launch.engineWorkflow.workflowId,
      limit: 250
    })
    const matches: string[] = []
    for (const candidate of page.data) {
      const execution = await client.getExecutionSnapshot(candidate.id)
      try {
        assertN8nWorkflowOrigin(launch, execution)
        matches.push(execution.id)
      } catch {
        /* Another original execution cannot bind this request. */
      }
    }
    if (page.nextCursor || matches.length > 1) {
      throw new Error('n8n_workflow_execution_unverifiable')
    }
    if (matches[0]) {
      await input.bind(launch, matches[0])
    }
  }
  const current = input.journal.get(launch.workflowRunId)
  if (!current) {
    throw new Error('n8n_workflow_launch_missing')
  }
  return {
    workflowRunId: current.workflowRunId,
    connectionId: request.connectionId,
    engineConnectionId: current.engineConnectionId,
    ...(current.creationRequestedAt ? { creationRequestedAt: current.creationRequestedAt } : {}),
    ...(current.engineWorkflow ? { engineWorkflow: current.engineWorkflow } : {}),
    ...(current.triggerRequestedAt ? { triggerRequestedAt: current.triggerRequestedAt } : {}),
    ...(current.executionId ? { executionId: current.executionId } : {})
  }
}
