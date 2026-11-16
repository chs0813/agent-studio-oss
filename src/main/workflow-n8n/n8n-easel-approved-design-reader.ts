import { isDeepStrictEqual } from 'node:util'
import { realpath } from 'node:fs/promises'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import type { N8nWorkflowLaunchConnection } from './n8n-workflow-launch-transport'
import type { EaselExecutionContext } from '../media/easel-module-execution'
import { frozenN8nWorkflowTask } from './n8n-workflow-task-bindings'
import { assertN8nWorkflowLaunchTransport } from './n8n-workflow-launch-transport'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'
import { nativeIdentitiesFromExecution } from './n8n-execution-snapshot'
import { n8nEaselPredecessorApprovals } from './n8n-easel-task-inputs'

/** Reads the existing owner; neither a caller-provided receipt nor a new approval is accepted. */
export function createN8nEaselApprovedDesignReader(
  current: () =>
    | {
        host: Pick<N8nNativeHost, 'readTask' | 'status' | 'credentialForN8n'> & {
          workflowLaunchJournal(): { get(id: string): N8nWorkflowLaunch | null }
        }
        connection: N8nWorkflowLaunchConnection
      }
    | undefined
) {
  return async (
    source: { workflowRunId: string; nodeId: string },
    context: EaselExecutionContext
  ) => {
    const runtime = current()
    const launch = runtime?.host.workflowLaunchJournal().get(source.workflowRunId)
    const task = launch && frozenN8nWorkflowTask(launch, source.nodeId)
    if (
      !runtime ||
      !launch?.executionId ||
      !launch.inputReceipts ||
      !task ||
      !task.binding.cwd ||
      (await realpath(task.binding.cwd)) !== (await realpath(context.path))
    ) {
      throw new Error('easel_design_approval_scope_mismatch')
    }
    await assertN8nWorkflowLaunchTransport(launch, runtime.host, runtime.connection)
    const client = runtime.connection.client()
    const execution = await client.getExecutionSnapshot(launch.executionId)
    await assertN8nWorkflowRetryOrigin(client, launch, execution)
    if (!['running', 'waiting'].includes(execution.status)) {
      throw new Error('easel_design_approval_execution_not_current')
    }
    const identities = nativeIdentitiesFromExecution(execution).filter(
      (identity) =>
        identity.executionId === execution.id &&
        identity.nodeId === source.nodeId &&
        identity.managedAgentId === task.binding.managedAgentId &&
        identity.engineConnectionId === launch.engineConnectionId
    )
    const item = identities.length === 1 ? await runtime.host.readTask(identities[0]) : null
    if (
      !item ||
      !['submitted', 'working'].includes(item.status) ||
      !isDeepStrictEqual(item.binding, task.binding)
    ) {
      throw new Error('easel_design_approval_task_not_current')
    }
    const approvals = await n8nEaselPredecessorApprovals(launch, execution, source.nodeId, client)
    const design = approvals.filter((approval) => approval.receipt.nodeId === 'design-table')
    if (design.length !== 1 || design[0]?.decision !== 'approved') {
      throw new Error('easel_design_approval_unverifiable')
    }
    return { approvalRef: design[0].approvalRef, receipt: design[0].receipt, binding: task.binding }
  }
}
