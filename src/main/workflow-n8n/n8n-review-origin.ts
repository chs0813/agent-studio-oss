import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import type { N8nReviewLaunch } from './n8n-review-launch-types'

const webhookItem = z.object({
  body: z.object({
    studioReview: z.object({ intentId: z.string(), workflowRunId: z.string() }).strict()
  })
})

/** Compare the protected original execution to main's journal before binding an execution ID. */
export function assertN8nReviewOrigin(launch: N8nReviewLaunch, execution: N8nExecutionSnapshot) {
  const start = execution.workflowData.nodes.find((node) => node.name === 'Executor: Start')
  const frames = execution.data?.resultData.runData?.['Executor: Start'] ?? []
  const origins = frames.flatMap((frame) =>
    (frame.data?.main ?? []).flatMap((port) =>
      (port ?? []).map((item) => webhookItem.safeParse(item.json))
    )
  )
  if (
    !launch.triggerRequestedAt ||
    execution.workflowId !== launch.engineWorkflow?.workflowId ||
    execution.workflowVersionId !== launch.engineWorkflow.versionId ||
    (launch.execution && execution.id !== launch.execution.executionId) ||
    start?.type !== 'n8n-nodes-base.webhook' ||
    start.parameters.httpMethod !== 'POST' ||
    start.parameters.path !== launch.webhookPath ||
    start.parameters.authentication !== 'headerAuth' ||
    start.credentials?.httpHeaderAuth?.id !== launch.bridge.credential.id ||
    origins.length !== 1 ||
    !origins[0]?.success ||
    !isDeepStrictEqual(origins[0].data.body.studioReview, {
      intentId: launch.intentId,
      workflowRunId: launch.workflowRunId
    })
  ) {
    throw new Error('n8n_review_execution_mismatch')
  }
}
