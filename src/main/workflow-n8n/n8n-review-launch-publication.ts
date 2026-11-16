import {
  n8nReviewDraft,
  type readN8nReviewDispatchTransport
} from './n8n-review-dispatch-transport'
import type { N8nReviewLaunch } from './n8n-review-launch-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'

/** Journal the upstream creation side effect before it can become ambiguous. */
export async function publishPreparedN8nReviewLaunch(
  launch: N8nReviewLaunch,
  deps: {
    kernel: CollaborationKernelRepository
    transport: Awaited<ReturnType<typeof readN8nReviewDispatchTransport>>
    timestamp(): string
    assertTransport(launch: N8nReviewLaunch): Promise<unknown>
    assertCurrent?: () => void
    bindExecution(launch: N8nReviewLaunch, id: string): Promise<unknown>
  }
) {
  const draft = n8nReviewDraft(launch)
  await deps.transport.client.installNativeBridgeCredential(deps.transport.credential)
  await deps.assertTransport(launch)
  deps.assertCurrent?.()
  const { id: _localId, active: _active, ...creation } = draft
  if (deps.kernel.getN8nReviewLaunch(launch.workflowRunId)?.engineCreationRequestedAt) {
    throw new Error('n8n_review_launch_reconcile_required')
  }
  launch = deps.kernel.putN8nReviewLaunch({
    ...launch,
    engineCreationRequestedAt: deps.timestamp()
  })
  const original = await deps.transport.client.createWorkflow(creation)
  if (!original.versionId) {
    throw new Error('n8n_review_version_unverifiable')
  }
  launch = deps.kernel.putN8nReviewLaunch({
    ...launch,
    engineWorkflow: { workflowId: original.id, versionId: original.versionId }
  })
  await deps.assertTransport(launch)
  deps.assertCurrent?.()
  await deps.transport.client.publishWorkflowVersion(original.id, original.versionId)
  await deps.transport.client.waitForWebhookRegistration(launch.webhookPath)
  await deps.assertTransport(launch)
  deps.assertCurrent?.()
  launch = deps.kernel.putN8nReviewLaunch({
    ...launch,
    triggerRequestedAt: deps.timestamp()
  })
  const acknowledgement = await deps.transport.client.triggerAutomation(
    launch.webhookPath,
    deps.transport.credential.data.value.replace(/^Bearer /, ''),
    { studioReview: { intentId: launch.intentId, workflowRunId: launch.workflowRunId } }
  )
  if (acknowledgement.workflowId !== original.id || acknowledgement.intentId !== launch.intentId) {
    throw new Error('n8n_review_acknowledgement_mismatch')
  }
  await deps.bindExecution(launch, acknowledgement.executionId)
}
