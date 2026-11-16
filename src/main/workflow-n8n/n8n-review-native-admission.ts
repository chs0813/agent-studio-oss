import type { NativeChatQueueAttempt } from '../native-chat/native-chat-message-queue-attempt'
import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { NativeWorkflowInputReceiptSchema } from '../../shared/agent-studio/workflow-input-receipt'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { workflowPromptHash } from '../workflow/workflow-prompt-evidence'
import { taskBusAttemptScopeId } from '../task-bus/task-bus-native-event-refs'
import {
  n8nAgentTaskRequestKey,
  n8nNativeExecutionKey,
  type N8nAgentTaskIdentity,
  type N8nAgentTaskSubmissionSchema
} from './n8n-native-agent-task'
import {
  N8nReviewNativeAdmissionSchema,
  N8nReviewOutputRefsSchema,
  type N8nReviewAdmissionRecord
} from './n8n-review-native-admission-types'

type Submission = z.infer<typeof N8nAgentTaskSubmissionSchema>
type Dependencies = {
  bridgeConnectionId: string
  repository: Pick<
    CollaborationKernelRepository,
    'putN8nReviewNativeAdmission' | 'getN8nReviewNativeAdmission' | 'getReference'
  >
  /** Verify the original engine execution against main's frozen review launch, not caller metadata. */
  verify(request: Submission): Promise<unknown>
  findAttempt?: (id: string, key: string, itemId: string) => NativeChatQueueAttempt | null
  onEvidence?: (workflowRunId: string) => void
}

function assertNativeItem(record: N8nReviewAdmissionRecord, item: NativeChatQueueItem) {
  if (
    item.hostKey !== 'local' ||
    item.idempotencyKey !== n8nAgentTaskRequestKey(record.identity, record.bridgeConnectionId) ||
    !isDeepStrictEqual(item.binding, record.admission.binding) ||
    item.text !== record.admission.resolvedPrompt.prompt ||
    (record.queueItemId && item.id !== record.queueItemId)
  ) {
    throw new Error('n8n_review_native_receipt_mismatch')
  }
}

export function n8nReviewAttemptScope(
  record: N8nReviewAdmissionRecord,
  item: NativeChatQueueItem,
  attempt?: NativeChatQueueAttempt | null
) {
  if (!record.queueItemId || !record.inputReceipt) {
    assertNativeItem(record, item)
    throw new Error('n8n_review_input_receipt_missing')
  }
  const proof = attempt ?? (item.id === record.queueItemId ? { original: item, item } : null)
  if (!proof || !isDeepStrictEqual(proof.item, item)) {
    throw new Error('n8n_review_native_receipt_mismatch')
  }
  assertNativeItem(record, proof.original)
  if (
    item.hostKey !== 'local' ||
    !isDeepStrictEqual(item.binding, record.admission.binding) ||
    item.text !== record.admission.resolvedPrompt.prompt
  ) {
    throw new Error('n8n_review_native_receipt_mismatch')
  }
  return {
    ...record.admission,
    inputReceipt: NativeWorkflowInputReceiptSchema.parse({
      ...record.inputReceipt,
      taskId: item.id,
      dispatchId: item.id
    })
  }
}

/** Native admission survives restart without introducing another task scheduler or result store. */
export class N8nReviewNativeAdmission {
  constructor(private readonly deps: Dependencies) {}

  async prepare(request: Submission) {
    if (!request.reviewOrigin) {
      throw new Error('n8n_review_origin_missing')
    }
    const saved = this.read(request)
    if (saved) {
      this.assertRequest(saved, request)
    }
    const admission = N8nReviewNativeAdmissionSchema.parse(await this.deps.verify(request))
    if (
      admission.workflowRunId !== request.reviewOrigin.workflowRunId ||
      admission.binding.managedAgentId !== request.managedAgentId ||
      admission.resolvedPrompt.prompt !== request.text ||
      admission.resolvedPrompt.promptSha256 !== workflowPromptHash(request.text)
    ) {
      throw new Error('n8n_review_admission_mismatch')
    }
    const record = this.deps.repository.putN8nReviewNativeAdmission({
      bridgeConnectionId: this.deps.bridgeConnectionId,
      identity: this.identity(request),
      origin: request.reviewOrigin,
      admission
    })
    return record.admission
  }

  async recordAccepted(request: Submission, item: NativeChatQueueItem): Promise<void> {
    const record = this.read(request)
    if (!record) {
      if (request.reviewOrigin) {
        throw new Error('n8n_review_admission_unverifiable')
      }
      return
    }
    this.assertRequest(record, request)
    assertNativeItem(record, item)
    const inputReceipt = NativeWorkflowInputReceiptSchema.parse({
      schemaVersion: 1,
      workflowRunId: record.admission.workflowRunId,
      nodeId: request.nodeId,
      taskId: item.id,
      dispatchId: item.id,
      targetAgentId: request.managedAgentId,
      provider: item.binding.agent,
      sessionId: item.binding.sessionId,
      promptSha256: workflowPromptHash(item.text),
      inputs: record.admission.resolvedPrompt.inputs
    })
    this.deps.repository.putN8nReviewNativeAdmission({
      ...record,
      queueItemId: item.id,
      inputReceipt
    })
    this.deps.onEvidence?.(record.origin.workflowRunId)
  }

  outputScope(identity: N8nAgentTaskIdentity, item: NativeChatQueueItem) {
    const record = this.read(identity)
    if (!record) {
      return null
    }
    return n8nReviewAttemptScope(
      record,
      item,
      this.deps.findAttempt?.(
        identity.managedAgentId,
        n8nAgentTaskRequestKey(identity, this.deps.bridgeConnectionId),
        item.id
      )
    )
  }

  recordOutput(identity: N8nAgentTaskIdentity, item: NativeChatQueueItem, output: unknown): void {
    const record = this.read(identity)
    if (!record) {
      return
    }
    this.outputScope(identity, item)
    const refs = N8nReviewOutputRefsSchema.parse(output)
    const nativeRunId = n8nNativeExecutionKey(
      this.deps.bridgeConnectionId,
      identity.executionId,
      identity.engineConnectionId
    )
    const taskScope = taskBusAttemptScopeId(item.id, nativeRunId, item.id)
    const result = refs.resultRef
    const value = refs.valueRefs[0]
    if (
      item.status !== 'completed' ||
      !item.turnId ||
      refs.executionId !== identity.executionId ||
      refs.nodeId !== identity.nodeId ||
      refs.queueItemId !== item.id ||
      refs.nativeTurnId !== item.turnId ||
      result.kind !== 'provider_message' ||
      result.ownerAgentId !== identity.managedAgentId ||
      result.provider !== item.binding.agent ||
      result.sessionId !== item.binding.sessionId ||
      result.scope.kind !== 'task' ||
      result.scope.id !== taskScope ||
      value.kind !== 'inline_json' ||
      value.scope.kind !== 'workflow' ||
      value.scope.id !== record.admission.workflowRunId ||
      refs.artifactRefs.some((ref) => ref.scope.kind !== 'task' || ref.scope.id !== taskScope) ||
      [result, value, ...refs.artifactRefs].some(
        (ref) => !isDeepStrictEqual(this.deps.repository.getReference(ref.refId), ref)
      )
    ) {
      throw new Error('n8n_review_output_receipt_mismatch')
    }
    this.deps.repository.putN8nReviewNativeAdmission({ ...record, outputRefs: refs })
    this.deps.onEvidence?.(record.origin.workflowRunId)
  }

  private read(identity: N8nAgentTaskIdentity) {
    return this.deps.repository.getN8nReviewNativeAdmission(
      n8nAgentTaskRequestKey(identity, this.deps.bridgeConnectionId)
    )
  }
  private identity(request: Submission): N8nAgentTaskIdentity {
    const {
      text: _text,
      automationOrigin: _automation,
      reviewOrigin: _review,
      ...identity
    } = request
    return identity
  }
  private assertRequest(record: N8nReviewAdmissionRecord, request: Submission) {
    if (
      !isDeepStrictEqual(record.origin, request.reviewOrigin) ||
      record.admission.resolvedPrompt.prompt !== request.text
    ) {
      throw new Error('n8n_review_admission_conflict')
    }
  }
}
