import type { N8nWorkflowDraft, N8nBridgeCredential } from './n8n-native-task-workflow'
import { addN8nProtectedNativeTrigger } from './n8n-automation-trigger'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'

/** Reuse the original protected trigger graph; the workflow origin has its own admission owner. */
export function addN8nWorkflowTrigger(
  draft: N8nWorkflowDraft,
  credential: N8nBridgeCredential,
  path: string
) {
  addN8nProtectedNativeTrigger(draft, credential, path, 'workflow')
}
const item = z.object({
  body: z.object({
    studioWorkflow: z.object({ workflowRunId: z.string(), intentId: z.string() }).strict()
  })
})
export function n8nWorkflowOrigin(execution: N8nExecutionSnapshot) {
  const origins = (execution.data?.resultData.runData?.Start ?? []).flatMap((frame) =>
    (frame.data?.main ?? []).flatMap((branch) =>
      (branch ?? []).map((value) => item.safeParse(value.json))
    )
  )
  return origins.length === 1 && origins[0]?.success ? origins[0].data.body.studioWorkflow : null
}
export function assertN8nWorkflowOrigin(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot
) {
  assertN8nWorkflowProtectedStart(launch, execution)
  if (
    execution.workflowVersionId !== launch.engineWorkflow?.versionId ||
    (launch.executionId && launch.executionId !== execution.id)
  ) {
    throw new Error('n8n_workflow_execution_mismatch')
  }
}
export function assertN8nWorkflowProtectedStart(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot
) {
  const start = execution.workflowData.nodes.find((node) => node.name === 'Start')
  const origin = n8nWorkflowOrigin(execution)
  if (
    !launch.triggerRequestedAt ||
    execution.workflowId !== launch.engineWorkflow?.workflowId ||
    start?.type !== 'n8n-nodes-base.webhook' ||
    start.parameters.httpMethod !== 'POST' ||
    start.parameters.path !== launch.webhookPath ||
    start.parameters.authentication !== 'headerAuth' ||
    start.credentials?.httpHeaderAuth?.id !== launch.bridge.credential.id ||
    !isDeepStrictEqual(origin, {
      workflowRunId: launch.workflowRunId,
      intentId: launch.intentId
    })
  ) {
    throw new Error('n8n_workflow_execution_mismatch')
  }
}
