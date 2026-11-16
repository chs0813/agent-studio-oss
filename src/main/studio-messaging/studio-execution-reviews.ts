import { performAttentionResolution } from './studio-attention-recovery'
import { reconcileRoomExecutionReviews } from './studio-execution-review-reconcile'
import { supersedeObsoleteRecovery } from './studio-recovery-supersession'
import { performRecoveryResolution } from './studio-recovery-resolution'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { executionReviewReference } from '../../shared/studio-execution-review'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { StudioApprovalQueue } from './studio-approval-queue'
import { recordExecutionReview, type ExecutionReviewReader } from './studio-execution-review-source'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import type { StudioNativeQueueReviewSource } from './studio-native-queue-review-source'

type Dependencies = {
  ticks?: AutomationInspectionTicks
  repository: RoomV2Repository
  approvals: StudioApprovalQueue
  privateSource?: StudioNativeQueueReviewSource
  owner: Pick<
    RoomV2Runtime,
    | 'nativeRecoveryReference'
    | 'reviewNativeRecovery'
    | 'recoverNativeReply'
    | 'abandonNativeDelivery'
  >
}

/** Automatically reconciles original owners; retains the handlers for already-issued approvals. */
export class StudioExecutionReviews {
  private readonly preparing = new Map<string, Promise<void>>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly unregister: () => void
  private unsubscribe?: () => void
  private closed = false

  constructor(private readonly deps: Dependencies) {
    this.unregister = deps.approvals.registerExecutionReviewOwner({
      executionReviewReference: (reference) => this.current(reference),
      executionReviewOriginalSource: (reference) =>
        reference.kind === 'native_queue'
          ? deps.privateSource?.originalRequest(reference)
          : undefined,
      executionReviewDecided: (request, decision) => this.apply(request, decision),
      executionReviewReconcile: () => this.reconcile()
    })
  }
  get hasActiveOperations(): boolean {
    return this.preparing.size > 0 || this.running.size > 0
  }
  start(): void {
    if (this.closed || this.unsubscribe) {
      return
    }
    const cleanups = [
      this.deps.repository.attentionChanges.subscribe(() => this.reconcile()),
      this.deps.privateSource?.subscribe(() => this.reconcile()),
      this.deps.ticks?.subscribeTick(
        () => this.reconcile(),
        () => 15_000
      )
    ]
    this.unsubscribe = () => cleanups.forEach((close) => close?.())
    this.reconcile()
  }
  close(): void {
    this.closed = true
    this.unsubscribe?.()
    this.unregister()
    // Original owner probes/handlers finish in their own lifetime; these are not cancellations.
  }

  private reconcile(): void {
    if (this.closed) {
      return
    }
    reconcileRoomExecutionReviews(this.deps, {
      consider: (reference) => this.consider(reference),
      apply: (request, decision) => this.apply(request, decision)
    })
    if (this.deps.privateSource && !this.preparing.has('private_queue')) {
      const operation = Promise.resolve().then(async () => {
        await this.deps.privateSource!.recoverPending()
        for (const reference of this.deps.privateSource!.pending()) {
          this.consider(reference)
        }
      })
      this.preparing.set('private_queue', operation)
      void operation.finally(() => this.preparing.delete('private_queue')).catch(() => undefined)
    }
  }

  private consider(reference: StudioExecutionReviewReference): void {
    if (this.closed || this.preparing.has(reference.attentionId)) {
      return
    }
    const operation = Promise.resolve().then(async () => {
      let superseded = false
      try {
        if (await supersedeObsoleteRecovery(this.deps, reference)) {
          superseded = true
          return
        }
        await (reference.kind === 'room_native'
          ? this.deps.owner.recoverNativeReply(reference.roomId, reference.attentionId)
          : this.deps.privateSource?.recover(reference))
      } finally {
        if (!this.closed && !superseded) {
          this.deps.approvals.requestRecovery(this.current(reference))
        }
      }
    })
    this.preparing.set(reference.attentionId, operation)
    void operation
      .finally(() => this.preparing.delete(reference.attentionId))
      .catch(() => undefined)
  }
  private current(reference: StudioExecutionReviewReference): StudioExecutionReviewReference {
    if (reference.kind === 'room_native') {
      return this.deps.owner.nativeRecoveryReference(reference.roomId, reference.attentionId)
    }
    if (!this.deps.privateSource) {
      throw new Error('studio_private_execution_review_unavailable')
    }
    return this.deps.privateSource.reference(reference)
  }
  private read(
    reference: StudioExecutionReviewReference
  ): ReturnType<ExecutionReviewReader['read']> {
    if (reference.kind === 'room_native') {
      return this.deps.owner.reviewNativeRecovery(reference.roomId, reference.attentionId)
    }
    if (!this.deps.privateSource) {
      return Promise.reject(new Error('studio_private_execution_review_unavailable'))
    }
    return this.deps.privateSource.read(reference)
  }

  private apply(request: RoomV2Event, decision: RoomV2Event): void {
    if (
      this.closed ||
      (!request.executionReviewAction && !request.recoveryReference && !request.attentionReview) ||
      this.running.has(request.id) ||
      this.deps.repository.getEventById(request.roomId, `${request.id}:execution-review-result`) ||
      this.deps.repository.getEventById(request.roomId, `${request.id}:recovery-result`) ||
      this.deps.repository.getEventById(request.roomId, `${request.id}:attention-result`)
    ) {
      return
    }
    const operation = Promise.resolve().then(() => this.perform(request, decision))
    this.running.set(request.id, operation)
    void operation.finally(() => this.running.delete(request.id)).catch(() => undefined)
  }

  private async perform(request: RoomV2Event, decision: RoomV2Event): Promise<void> {
    if (request.attentionReview) {
      performAttentionResolution(this.deps, request, decision)
      return
    }
    if (request.recoveryReference) {
      await performRecoveryResolution(this.deps, request, decision)
      return
    }
    const action = request.executionReviewAction
    if (!action || this.closed) {
      return
    }
    let claimed = false
    try {
      const stored = this.deps.repository.getEventById(request.roomId, decision.id)
      if (
        JSON.stringify(stored) !== JSON.stringify(decision) ||
        decision.causationId !== request.id ||
        decision.approvalRecord?.kind !== 'unknown_result' ||
        !['approve', 'decline'].includes(decision.approvalRecord.decision ?? '')
      ) {
        throw new Error('studio_execution_review_decision_invalid')
      }
      if (
        this.deps.repository.getEventById(request.roomId, `${request.id}:execution-review-claim`)
      ) {
        claimed = true
        throw new Error('studio_execution_review_previous_claim_unverifiable')
      }
      if (decision.approvalRecord.decision === 'decline') {
        recordExecutionReview(
          this.deps.repository,
          request,
          decision,
          'returned',
          '核对未获批准；原执行问题仍由原 owner 交用户处理，不重发。'
        )
        return
      }
      const item = this.deps.repository
        .listAttentionItems(request.roomId)
        .find((item) => item.id === action.attentionId)
      if (item?.status === 'resolved') {
        recordExecutionReview(
          this.deps.repository,
          request,
          decision,
          'returned',
          '原 owner 已处理此待办，不重复执行核对或重发。'
        )
        return
      }
      this.assertSource(action)
      claimed = true
      if (
        recordExecutionReview(
          this.deps.repository,
          request,
          decision,
          'claimed',
          '开始读取原 owner 的执行记录，不授权重发。'
        )
      ) {
        throw new Error('studio_execution_review_claim_exists')
      }
      const review = await this.read(action)
      if (this.closed) {
        return
      }
      this.assertSource(action)
      if (review.outcome === 'verified' || review.outcome === 'failed') {
        const recovered =
          action.kind === 'room_native'
            ? await this.deps.owner
                .recoverNativeReply(action.roomId, action.attentionId)
                .then(() => true)
            : ((await this.deps.privateSource?.recover(action)) ?? false)
        if (this.closed) {
          return
        }
        recordExecutionReview(
          this.deps.repository,
          request,
          decision,
          'returned',
          recovered
            ? '原记录已由原 owner 处理；本核对没有重发任务。'
            : '原 owner 仍未能确认结果；请用户查看原记录，不重发。'
        )
      } else {
        recordExecutionReview(
          this.deps.repository,
          request,
          decision,
          'returned',
          '原 owner 仍不能确认结果；原待处理项保留交用户核对，不重发。'
        )
      }
    } catch {
      if (!this.closed) {
        try {
          recordExecutionReview(
            this.deps.repository,
            request,
            decision,
            claimed ? 'unverifiable' : 'not_started',
            '核对未能可靠完成；保留原执行来源，请用户核对，不自动重复执行。'
          )
        } catch {
          console.warn('[studio-execution-review] review receipt requires inspection')
        }
      }
    }
  }

  private assertSource(action: NonNullable<RoomV2Event['executionReviewAction']>): void {
    if (JSON.stringify(this.current(action)) !== JSON.stringify(executionReviewReference(action))) {
      throw new Error('studio_execution_review_source_changed')
    }
  }
}
