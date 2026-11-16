import {
  StudioExecutionReviewActionSchema,
  executionReviewReference,
  type StudioExecutionReviewAction
} from '../../shared/studio-execution-review'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioRoomApprovalExecution } from '../../shared/studio-room-approval-execution'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import type { RoomV2RecoveryReview } from '../../shared/room-v2-api-types'
import type { StudioApprovalQueue } from './studio-approval-queue'

export function executionReviewApprovalSource(
  input: StudioExecutionReviewAction,
  deps: StudioApprovalDependencies
) {
  const action = StudioExecutionReviewActionSchema.parse(input)
  const reference = executionReviewReference(action)
  const current = deps.executionReviewReference?.(reference)
  if (
    JSON.stringify(reference) !== JSON.stringify(current) ||
    action.review.provider !== action.provider
  ) {
    throw new Error('studio_execution_review_source_changed')
  }
  return {
    action,
    input: {
      category: 'irreversible',
      title: '核对原执行结果',
      detail: `系统为原执行 ${action.kind === 'room_native' ? action.wakeId : action.queueItemId} 请求核对。只采纳原 owner 的可靠记录，不重发原消息、不创建新尝试。${action.reviewReadError ? '原 owner 读取失败，不能确认结果。' : `原 owner 读取结果：${action.review.outcome}；活动状态：${action.review.executionState ?? 'unverifiable'}。`}审批前读取本申请的原记录。`
    }
  }
}

export function recordExecutionReview(
  repository: Pick<RoomV2Repository, 'appendEvent'>,
  request: RoomV2Event,
  decision: RoomV2Event,
  state: StudioRoomApprovalExecution['state'],
  body: string
) {
  const action = request.executionReviewAction
  if (!action) {
    throw new Error('studio_execution_review_action_missing')
  }
  const id = `${request.id}:execution-review-${state === 'claimed' ? 'claim' : 'result'}`
  return repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: request.roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio:execution-review' },
    correlationId: action.attentionId,
    causationId: decision.id,
    ...(action.kind === 'room_native'
      ? {
          executionReviewExecution: {
            schemaVersion: 1,
            requestId: request.id,
            replyId: action.eventId,
            state,
            decisionId: decision.id
          }
        }
      : {
          nativeQueueReviewExecution: {
            schemaVersion: 1,
            requestId: request.id,
            itemId: action.queueItemId,
            state,
            decisionId: decision.id
          }
        }),
    body,
    createdAt: new Date().toISOString()
  }).replayed
}

export type ExecutionReviewReader = {
  reference: (reference: StudioExecutionReviewReference) => StudioExecutionReviewReference
  read: (
    reference: StudioExecutionReviewReference
  ) => Promise<RoomV2RecoveryReview & { readError?: 'original_owner_read_failed' }>
}
export async function prepareExecutionReviewRequest(
  initial: StudioExecutionReviewReference,
  approvals: StudioApprovalQueue,
  reader: ExecutionReviewReader,
  closed: () => boolean
) {
  try {
    const reference = reader.reference(initial)
    let review: RoomV2RecoveryReview
    let reviewReadError: 'original_owner_read_failed' | undefined
    try {
      const { readError, ...result } = await reader.read(reference)
      review = result
      reviewReadError = readError
    } catch {
      review = {
        provider: reference.provider,
        outcome: 'unconfirmed',
        replyPreview: null,
        executionState: 'unverifiable'
      }
      reviewReadError = 'original_owner_read_failed'
    }
    if (closed() || JSON.stringify(reference) !== JSON.stringify(reader.reference(reference))) {
      return
    }
    approvals.requestExecutionReview(
      StudioExecutionReviewActionSchema.parse({
        ...reference,
        review,
        reviewedAt: new Date().toISOString(),
        ...(reviewReadError ? { reviewReadError } : {})
      })
    )
  } catch {
    if (!closed()) {
      console.warn('[studio-execution-review] original execution still requires inspection')
    }
  }
}
