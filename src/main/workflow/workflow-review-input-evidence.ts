import { isDeepStrictEqual } from 'node:util'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import { NativeWorkflowInputReceiptSchema } from '../../shared/agent-studio/workflow-input-receipt'
import { parseBinding, formatPromptValue } from './workflow-data-plane-utils'
import { workflowPromptHash, workflowPromptInput } from './workflow-prompt-evidence'
import { assertWorkflowReviewEvidenceScope } from './workflow-review-evidence'

/** Read-only transport certification; never creates a contract or authenticates a verdict. */
export function readWorkflowReviewInputEvidence(input: {
  intentId: string
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
}) {
  const { kernel, authority } = input
  const intent = kernel.getWorkflowReviewIntent(input.intentId)
  const run = intent?.workflowRunId ? authority.get(intent.workflowRunId) : null
  const identity = intent?.workflowRunId
    ? authority.getExecutionIdentity(intent.workflowRunId)
    : null
  if (
    !intent ||
    intent.status !== 'dispatched' ||
    !run ||
    !identity ||
    run.status !== 'completed' ||
    (run.executionAuthority !== 'native_orchestration' && run.executionAuthority !== 'n8n') ||
    (run.executionAuthority === 'n8n' &&
      (!run.n8nExecution || !isDeepStrictEqual(run.n8nExecution, identity.n8nExecution))) ||
    run.workflowRunId !== intent.workflowRunId ||
    run.definition.workflowId !== intent.workflowId ||
    run.correlationId !== intent.correlationId ||
    run.definitionVersion !== intent.definitionVersion ||
    run.executionPlanHash !== intent.executionPlanHash ||
    identity.correlationId !== intent.correlationId ||
    identity.definitionVersion !== intent.definitionVersion ||
    identity.executionPlanHash !== intent.executionPlanHash ||
    run.nodes.length !== 2 ||
    run.definition.nodes.length !== 2
  ) {
    throw new Error('workflow_review_input_run_mismatch')
  }
  const executor = run.definition.nodes.find(
    (node) => node.task?.targetAgentId === intent.executorAgentId
  )
  const reviewer = run.definition.nodes.find(
    (node) => node.task?.targetAgentId === intent.reviewerAgentId
  )
  const producer = run.nodes.find((node) => node.nodeId === executor?.id)
  const consumer = run.nodes.find((node) => node.nodeId === reviewer?.id)
  const draft = producer?.valueRefs?.[0]
  const review = consumer?.valueRefs?.[0]
  if (
    !executor?.task ||
    !reviewer?.task ||
    !producer ||
    !consumer ||
    producer === consumer ||
    producer.runId !== identity.nativeRunId ||
    consumer.runId !== identity.nativeRunId ||
    producer.valueRefs?.length !== 1 ||
    consumer.valueRefs?.length !== 1 ||
    producer.resultRefs?.length !== 1 ||
    consumer.resultRefs?.length !== 1 ||
    draft?.kind !== 'inline_json' ||
    review?.kind !== 'inline_json'
  ) {
    throw new Error('workflow_review_input_nodes_mismatch')
  }
  for (const [refId, agentId] of [
    [draft.refId, intent.executorAgentId],
    [review.refId, intent.reviewerAgentId]
  ]) {
    assertWorkflowReviewEvidenceScope({
      refId: refId!,
      executorAgentId: agentId!,
      workflowRun: run,
      repository: kernel,
      readNodeIdentity: (runId, nodeId) => authority.getNodeExecutionIdentity(runId, nodeId)
    })
  }
  const producerIdentity = authority.getNodeExecutionIdentity(run.workflowRunId, producer.nodeId)
  const consumerIdentity = authority.getNodeExecutionIdentity(run.workflowRunId, consumer.nodeId)
  if (
    !producerIdentity ||
    !consumerIdentity ||
    new Set([intent.coordinator.sessionId, producerIdentity.sessionId, consumerIdentity.sessionId])
      .size !== 3 ||
    new Set([intent.coordinator.systemId, producerIdentity.provider, consumerIdentity.provider])
      .size < 2
  ) {
    throw new Error('workflow_review_input_roles_mismatch')
  }
  const parsed = NativeWorkflowInputReceiptSchema.safeParse(
    consumerIdentity.completion?.inputReceipt
  )
  if (!parsed.success) {
    throw new Error('workflow_review_input_receipt_missing')
  }
  const receipt = parsed.data
  const bindings = Object.entries(reviewer.task.bindings ?? {})
  if (
    bindings.length !== 1 ||
    reviewer.dependsOn.length !== 1 ||
    reviewer.dependsOn[0] !== producer.nodeId
  ) {
    throw new Error('workflow_review_input_binding_mismatch')
  }
  const [name, rawReference] = bindings[0]!
  const reference = parseBinding(rawReference)
  const expected = workflowPromptInput(name, reference, draft.value, run)
  const token = `{{${name}}}`
  const template = reviewer.task.prompt
  if (
    !expected ||
    expected.sourceNodeId !== producer.nodeId ||
    !template.includes(token) ||
    template.split(token).join('').includes('{{') ||
    !isDeepStrictEqual(receipt.inputs, [expected]) ||
    receipt.workflowRunId !== run.workflowRunId ||
    receipt.nodeId !== consumer.nodeId ||
    receipt.taskId !== consumer.taskId ||
    receipt.dispatchId !== consumer.dispatchId ||
    receipt.targetAgentId !== intent.reviewerAgentId ||
    receipt.provider !== consumerIdentity.provider ||
    receipt.sessionId !== consumerIdentity.sessionId ||
    receipt.promptSha256 !==
      workflowPromptHash(template.split(token).join(formatPromptValue(draft.value)))
  ) {
    throw new Error('workflow_review_input_receipt_mismatch')
  }
  return {
    intentId: intent.intentId,
    contractId: intent.contractId,
    round: intent.round,
    workflowRunId: run.workflowRunId,
    draftRefId: draft.refId,
    reviewRefId: review.refId,
    receipt
  }
}
