import type { N8nReviewLaunch } from './n8n-review-launch-types'
import type { N8nReviewRuntime } from './n8n-review-runtime'
import { buildN8nReviewTaskWorkflow } from './n8n-review-task-workflow'
import { addN8nReviewTrigger } from './n8n-review-trigger'

export function n8nReviewDraft(launch: N8nReviewLaunch) {
  const nodes = launch.targets.map((target) => {
    const task = launch.definition.nodes.find((node) => node.id === target.nodeId)?.task
    if (!task) {
      throw new Error('n8n_review_task_missing')
    }
    return { role: target.role, nodeId: target.nodeId, task }
  })
  const executor = nodes.find((node) => node.role === 'executor')
  const reviewer = nodes.find((node) => node.role === 'reviewer')
  if (!executor || (!reviewer && launch.reviewMode !== 'lead_review')) {
    throw new Error('n8n_review_target_mismatch')
  }
  const credential = { kind: 'credential' as const, ...launch.bridge.credential }
  const draft = buildN8nReviewTaskWorkflow({
    url: launch.bridge.url,
    credential,
    engineConnectionId: launch.engineConnectionId,
    workflowId: launch.definition.workflowId,
    title: launch.definition.title,
    executor,
    ...(launch.reviewMode === 'lead_review'
      ? { reviewMode: 'lead_review' as const }
      : { reviewer: reviewer! }),
    roundInput: launch.roundInput,
    reviewOrigin: { intentId: launch.intentId, workflowRunId: launch.workflowRunId }
  })
  addN8nReviewTrigger(draft, credential, launch.webhookPath)
  return draft
}

export async function readN8nReviewDispatchTransport(
  runtime: N8nReviewRuntime | null,
  closed: boolean
) {
  if (!runtime || closed) {
    throw new Error('n8n_review_runtime_unavailable')
  }
  await runtime.host.ensureCallbackReady?.()
  await runtime.ready
  if (runtime.startupError) {
    throw new Error('n8n_review_runtime_unavailable')
  }
  const settings = runtime.connection.status().settings
  const bridge = runtime.host.status()
  if (
    !settings ||
    !bridge.running ||
    !bridge.connectionId ||
    !bridge.bridgeUrl ||
    !bridge.capabilities.output
  ) {
    throw new Error('n8n_review_runtime_unavailable')
  }
  const [engineId] = await runtime.connection.verifiedNativeEngineIdentities()
  if (!engineId || runtime.connection.status().settings?.connectionId !== settings.connectionId) {
    throw new Error('n8n_review_engine_unverifiable')
  }
  const credential = runtime.host.credentialForN8n()
  return {
    runtime,
    client: runtime.connection.client(),
    engineId,
    bridge: { connectionId: bridge.connectionId, bridgeUrl: bridge.bridgeUrl },
    credential
  }
}

export async function assertN8nReviewDispatchTransport(
  launch: N8nReviewLaunch,
  runtime: N8nReviewRuntime | null,
  closed: boolean
) {
  const transport = await readN8nReviewDispatchTransport(runtime, closed)
  if (
    transport.engineId !== launch.engineConnectionId ||
    transport.bridge.connectionId !== launch.bridge.connectionId ||
    transport.bridge.bridgeUrl !== launch.bridge.url ||
    transport.credential.id !== launch.bridge.credential.id
  ) {
    throw new Error('n8n_review_engine_changed')
  }
  return transport
}

export async function readN8nReviewEngineTransport(
  launch: N8nReviewLaunch,
  runtime: N8nReviewRuntime | null,
  closed: boolean
) {
  if (!runtime || closed) {
    throw new Error('n8n_review_runtime_unavailable')
  }
  await runtime.ready
  const settings = runtime.connection.status().settings
  const identities = await runtime.connection.verifiedNativeEngineIdentities()
  if (
    !settings ||
    settings.connectionId !== runtime.connection.status().settings?.connectionId ||
    !identities.includes(launch.engineConnectionId)
  ) {
    throw new Error('n8n_review_engine_changed')
  }
  return { runtime, client: runtime.connection.client() }
}
