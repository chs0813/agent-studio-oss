import { isDeepStrictEqual } from 'node:util'
import {
  StudioExecutionReviewReferenceSchema,
  type StudioExecutionReviewReference
} from '../../shared/studio-execution-review'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { studioApprovalEntry } from './studio-approval-original-source'
import { studioApprovalRequestId, studioApprovalAttentionId } from './studio-approval-attention'
import { recoveryMessageExcerpt, recoveryRequestBody } from './studio-recovery-copy'

/** A separate decision attention leaves the native owner's recovery attention and clock intact. */
export function requestRecoveryHandling(
  deps: StudioApprovalDependencies,
  input: StudioExecutionReviewReference
) {
  const reference = StudioExecutionReviewReferenceSchema.parse(input)
  if (!isDeepStrictEqual(deps.executionReviewReference?.(reference), reference)) {
    throw new Error('studio_recovery_source_changed')
  }
  if (!deps.policy) {
    throw new Error('studio_recovery_policy_unavailable')
  }
  const { roomId, agentId } = reference
  if (deps.repository.getRoom(roomId)?.status !== 'active') {
    throw new Error('studio_recovery_room_unavailable')
  }
  const key = nativeRecoveryRequestKey(reference)
  const requestId = studioApprovalRequestId(key)
  const attentionId = studioApprovalAttentionId(key)
  let request = deps.repository.getEventById(roomId, requestId)
  const newlyCreated = !request
  if (request && !isDeepStrictEqual(request.recoveryReference, reference)) {
    throw new Error('studio_recovery_source_changed')
  }
  if (!request) {
    const record = deps.policy.prepare({
      category: 'unknown_result',
      agentId,
      roomId,
      requestId,
      ...(reference.kind === 'native_queue' ? { resourceProjectId: reference.projectId } : {})
    })
    const approver = record.route.approverId
      ? (deps.describeAgent(record.route.approverId) ?? record.route.approverId)
      : '用户'
    request = deps.repository.appendEvent({
      schemaVersion: 2,
      id: requestId,
      idempotencyKey: requestId,
      roomId,
      type: 'approval',
      actor: { kind: 'agent', id: agentId },
      subjectAgentId: agentId,
      correlationId: reference.attentionId,
      ...(reference.kind === 'room_native' ? { causationId: reference.eventId } : {}),
      approvalRecord: record,
      recoveryReference: reference,
      body: recoveryRequestBody({
        approver,
        member: deps.describeAgent(agentId) ?? '该成员',
        excerpt:
          reference.kind === 'native_queue'
            ? recoveryMessageExcerpt(deps.executionReviewOriginalSource?.(reference))
            : null
      }),
      createdAt: (deps.now?.() ?? new Date()).toISOString()
    }).event
  }
  const now = (deps.now?.() ?? new Date()).toISOString()
  const attention =
    deps.repository.getAttentionItem(roomId, attentionId) ??
    deps.repository.putAttentionItem({
      schemaVersion: 2,
      id: attentionId,
      roomId,
      source: { kind: 'event', id: request.id },
      category: 'approval_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
  const original = deps.repository.getAttentionItem(roomId, reference.attentionId)
  if (original && original.recoveryRequestId !== request.id) {
    deps.repository.putAttentionItem({ ...original, recoveryRequestId: request.id })
  }
  const entry = studioApprovalEntry(
    deps,
    attentionId,
    roomId,
    request,
    attention.status,
    attention.createdAt
  )
  if (newlyCreated && request.approvalRecord) {
    deps.policy.forward(request, entry, request.approvalRecord)
  }
  return entry
}

/** A new recovery decision must never reuse a historical read-only execution-review approval. */
export const nativeRecoveryRequestKey = (reference: StudioExecutionReviewReference) =>
  `native-recovery-handling:${reference.attentionId}:${reference.sourceHash}`
