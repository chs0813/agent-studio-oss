import { nativeChatQueueItemId } from '../native-chat/native-chat-message-queue-identity'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { findNativeQueueAttempt } from '../native-chat/native-chat-message-queue-attempt'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { JsonValue } from '../../shared/agent-studio/workflow-v2-types'
import type { reviewAuthorityFixture } from './n8n-review-authority.fixture'
import { N8nReviewNativeAdmission } from './n8n-review-native-admission'
import { N8nNativeAgentTasks, n8nAgentTaskRequestKey } from './n8n-native-agent-task'
import { N8nNativeTaskOutput } from './n8n-native-task-output'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'

/** Exercise the real admission/output/data-plane contract using fixture native receipts. */
export async function completeReviewFixture(
  f: ReturnType<typeof reviewAuthorityFixture>,
  runId: string,
  nodeId: string,
  text: string,
  value: JsonValue,
  items: NativeChatQueueItem[],
  suffix = '',
  successor = false
) {
  const launch = f.kernel.getN8nReviewLaunch(runId)
  const target = launch?.targets.find((entry) => entry.nodeId === nodeId)
  const task = launch?.definition.nodes.find((entry) => entry.id === nodeId)?.task
  if (!launch?.execution || !target || !task) {
    throw new Error('fixture_launch_missing')
  }
  const identity = {
    executionId: launch.execution.executionId,
    engineConnectionId: launch.engineConnectionId,
    nodeId,
    requestId: 'first',
    managedAgentId: target.binding.managedAgentId
  }
  const request = {
    ...identity,
    text,
    reviewOrigin: { intentId: launch.intentId, workflowRunId: runId }
  }
  const admission = new N8nReviewNativeAdmission({
    bridgeConnectionId: launch.bridge.connectionId,
    findAttempt: (id, key, itemId) => f.findManagedRequestAttempt(id, key, itemId),
    repository: f.kernel,
    verify: (input) => f.authority.verifyAdmission(input)
  })
  await admission.prepare(request)
  const item: NativeChatQueueItem = {
    id: `original-queue-${nodeId}${suffix}`,
    idempotencyKey: n8nAgentTaskRequestKey(identity, launch.bridge.connectionId),
    hostKey: 'local',
    binding: target.binding,
    text,
    status: 'completed',
    turnId: `original-turn-${nodeId}${suffix}`,
    createdAt: f.now,
    updatedAt: f.now
  }
  items.push(item)
  f.findManagedRequest.mockImplementation(
    (agentId, key) =>
      items.find(
        (entry) => entry.binding.managedAgentId === agentId && entry.idempotencyKey === key
      ) ?? null
  )
  f.findManagedRequestAttempt.mockImplementation((id, key, itemId) => {
    const original = f.findManagedRequest(id, key)
    const selected = original && findNativeQueueAttempt(original, items, itemId)
    return original && selected ? { original, item: selected } : null
  })
  await admission.recordAccepted(request, item)
  let outputItem = item
  if (successor) {
    item.status = 'failed'
    item.failureKind = 'execution'
    const retryKey = `retry:${item.id}`
    outputItem = {
      ...item,
      id: nativeChatQueueItemId(nativeChatQueueScopeKey(item), retryKey),
      idempotencyKey: retryKey,
      retryOfItemId: item.id,
      status: 'completed',
      failureKind: undefined,
      turnId: `successor-turn-${nodeId}${suffix}`
    }
    items.push(outputItem)
  }
  const tasks = new N8nNativeAgentTasks({
    connectionId: launch.bridge.connectionId,
    findAccepted: async (agentId, key) => f.findManagedRequest(agentId, key),
    findAttempt: async (id, key, itemId) =>
      f.findManagedRequestAttempt(id, key, itemId)?.item ?? null,
    resolveBinding: async () => target.binding,
    getQueue: async () => ({ hostKey: 'local', binding: target.binding, items }),
    send: async () => {
      throw new Error('output_must_not_dispatch')
    }
  })
  const dataPlane = new WorkflowDataPlane({
    repository: f.kernel,
    agents: { getManagedAgentInstances: () => f.agents }
  })
  const output = new N8nNativeTaskOutput({
    tasks,
    repository: f.kernel,
    dataPlane,
    reviewAdmission: admission,
    readOutput: async () => ({
      artifactRefs: [],
      messages: [
        {
          id: `final-${nodeId}${suffix}`,
          role: 'assistant',
          source: 'transcript',
          timestamp: Date.now(),
          turnId: outputItem.turnId,
          phase: 'final_answer',
          blocks: [{ type: 'text', text: JSON.stringify(value) }]
        }
      ]
    })
  })
  return {
    item: outputItem,
    original: item,
    output: await output.materialize({ ...identity, output: task.output })
  }
}
