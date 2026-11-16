import { isDeepStrictEqual } from 'node:util'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { assertN8nWorkflowOrigin, assertN8nWorkflowProtectedStart } from './n8n-workflow-trigger'
import { sameN8nNativeRetryGraph } from './n8n-native-failure-retry'

/** Native n8n retries can omit version metadata; their complete frozen graph must match the versioned ancestor. */
export async function assertN8nWorkflowRetryOrigin(
  client: Pick<N8nEngineClient, 'getExecutionSnapshot'>,
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot
) {
  let current = execution
  const seen = new Set<string>()
  for (let step = 0; step < 32; step++) {
    assertN8nWorkflowProtectedStart(launch, current)
    if (current.workflowVersionId === launch.engineWorkflow?.versionId) {
      assertN8nWorkflowOrigin({ ...launch, executionId: undefined }, current)
      return
    }
    if (!current.retryOf || seen.has(current.id)) {
      break
    }
    seen.add(current.id)
    const parent = await client.getExecutionSnapshot(current.retryOf)
    const { connections, settings } = current.workflowData
    if (
      !connections ||
      typeof connections !== 'object' ||
      Array.isArray(connections) ||
      !settings ||
      typeof settings !== 'object' ||
      Array.isArray(settings) ||
      !sameN8nNativeRetryGraph(current.workflowData, parent.workflowData) ||
      (current.workflowVersionId != null &&
        isDeepStrictEqual(current.workflowData, parent.workflowData))
    ) {
      break
    }
    current = parent
  }
  throw new Error('n8n_workflow_execution_mismatch')
}
