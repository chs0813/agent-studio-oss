import type { StudioApprovalPlanUse } from '../../shared/studio-approval-plan'
import {
  nativePermissionActionSource,
  type StudioNativeActionSource
} from './studio-permission-action-source'
import { studioApprovalDecisionId } from './studio-approval-attention'
import type { NativeSessionToolResult } from '../../shared/native-session-tool-types'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalQueue } from './studio-approval-queue'
import {
  originalPermissionExecutionUnverifiable,
  recordOriginalPermissionExecution,
  type StudioPermissionOriginInput,
  studioPermissionOriginKey
} from './studio-permission-request-origin'

type Pending = {
  action: StudioPermissionAction
  argumentsJson: string
  roomId: string
  planUse?: StudioApprovalPlanUse
  entry?: StudioApprovalEntry
  phase: 'waiting' | 'running'
  claimAttempted?: boolean
  isCurrent: () => boolean
  invoke: () => Promise<NativeSessionToolResult>
  promise: Promise<NativeSessionToolResult>
  resolve: (result: NativeSessionToolResult) => void
}
const denied = (text: string): NativeSessionToolResult => ({ success: false, text })

/** The original queue stores decisions and execution claims; this map only holds live RPC continuations. */
export class StudioPermissionActions {
  private readonly pending = new Map<string, Pending>()
  private readonly unsubscribe: () => void
  private closed = false
  private activeInvocations = 0
  hasPendingAction = (actionId: string) => this.pending.has(actionId)
  get hasActiveOperations(): boolean {
    return this.activeInvocations > 0
  }

  readArguments(roomId: string, action: StudioPermissionAction): unknown {
    const pending = this.pending.get(action.actionId)
    if (
      this.closed ||
      !pending ||
      pending.roomId !== roomId ||
      !pending.isCurrent() ||
      JSON.stringify(pending.action) !== JSON.stringify(action)
    ) {
      throw new Error('studio_permission_original_arguments_unverifiable')
    }
    return JSON.parse(pending.argumentsJson)
  }

  constructor(
    private readonly deps: { repository: RoomV2Repository; approvals: StudioApprovalQueue }
  ) {
    this.unsubscribe = deps.repository.subscribeRoomEvents(null, () =>
      queueMicrotask(() => this.reconcile())
    )
  }

  originalExecutionUnverifiable(input: StudioPermissionOriginInput): boolean {
    return originalPermissionExecutionUnverifiable(this.deps.repository, input)
  }

  execute(
    input: StudioNativeActionSource & {
      roomId: string
      invoke: (argumentsSnapshot: unknown) => Promise<NativeSessionToolResult>
    }
  ): Promise<NativeSessionToolResult> {
    if (this.closed || !input.request.isCurrent()) {
      return Promise.resolve(denied('studio_permission_action_not_current'))
    }
    let source: ReturnType<typeof nativePermissionActionSource>
    try {
      source = nativePermissionActionSource(input)
    } catch (cause) {
      return Promise.resolve(
        denied(cause instanceof Error ? cause.message : 'studio_permission_action_invalid')
      )
    }
    const { action, serialized } = source
    const request = input.request
    const previous = this.pending.get(action.actionId)
    if (previous) {
      return JSON.stringify(previous.action) === JSON.stringify(action)
        ? previous.promise
        : Promise.resolve(denied('studio_permission_action_conflict'))
    }
    if (this.originalExecutionUnverifiable({ ...input, permissionId: action.permissionId })) {
      return Promise.resolve(
        denied(
          'studio_permission_original_execution_unverifiable: review the original owner; do not replay'
        )
      )
    }
    let resolve!: Pending['resolve']
    const promise = new Promise<NativeSessionToolResult>((done) => {
      resolve = done
    })
    const pending: Pending = {
      action,
      argumentsJson: serialized,
      roomId: input.roomId,
      phase: 'waiting',
      isCurrent: request.isCurrent,
      invoke: () => input.invoke(JSON.parse(serialized)),
      promise,
      resolve
    }
    this.pending.set(action.actionId, pending)
    try {
      pending.planUse = this.deps.approvals.claimPlanUse(action)
      pending.entry = this.deps.approvals.requestPermission(input.roomId, action, pending.planUse)
      this.reconcile()
    } catch (error) {
      this.finish(
        pending,
        denied(error instanceof Error ? error.message : 'studio_permission_request_failed')
      )
    }
    return promise
  }

  reconcile(): void {
    if (this.closed) {
      return
    }
    for (const pending of this.pending.values()) {
      if (pending.phase !== 'waiting' || !pending.entry) {
        continue
      }
      if (!pending.isCurrent()) {
        this.fail(pending, 'studio_permission_action_not_current: review the original native turn')
        continue
      }
      try {
        const decision = this.deps.approvals.decision(pending.roomId, pending.entry.attentionId)
        if (decision === 'decline') {
          const original = this.deps.repository.getEventById(
            pending.roomId,
            studioApprovalDecisionId(pending.entry.attentionId)
          )
          if (!original?.body) {
            throw new Error('studio_permission_decision_record_missing')
          }
          this.finish(
            pending,
            denied(
              `studio_permission_declined: ${original.actor.kind}:${original.actor.id} — ${original.body}`
            )
          )
        } else if (decision === 'approve') {
          pending.phase = 'running'
          void this.invoke(pending)
        }
      } catch {
        this.fail(pending, 'studio_permission_decision_unverifiable: review the original owner')
      }
    }
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.unsubscribe()
    for (const pending of this.pending.values()) {
      this.fail(pending, 'studio_permission_owner_closed: review the original native turn')
    }
  }

  private async invoke(pending: Pending): Promise<void> {
    try {
      if (!pending.isCurrent() || this.closed) {
        throw new Error('studio_permission_action_not_current')
      }
      const source = this.deps.repository
        .listAttentionItems(pending.roomId)
        .find((entry) => entry.id === pending.entry?.attentionId)?.source.id
      const event = source ? this.deps.repository.getEventById(pending.roomId, source) : null
      if (
        !event?.permissionAction ||
        JSON.stringify(event.permissionAction) !== JSON.stringify(pending.action)
      ) {
        throw new Error('studio_permission_action_expired_or_changed')
      }
      if (
        pending.action.requestOrigin &&
        this.deps.repository.unresolvedPermissionExecution(
          pending.roomId,
          studioPermissionOriginKey(pending.action)
        )
      ) {
        throw new Error('studio_permission_original_execution_unverifiable')
      }
      if (pending.planUse) {
        this.deps.approvals.assertPlanUse(pending.planUse, pending.action)
      }
      pending.claimAttempted = true
      if (this.record(pending, 'claimed')) {
        throw new Error('studio_permission_execution_unverifiable: original claim already exists')
      }
      let result: NativeSessionToolResult
      this.activeInvocations++
      try {
        result = await pending.invoke()
      } finally {
        this.activeInvocations--
      }
      if (this.closed) {
        return
      }
      if (!pending.isCurrent()) {
        this.fail(
          pending,
          'studio_permission_execution_unverifiable: original native turn no longer owns the result'
        )
        return
      }
      // Returned means the original RPC handler responded, not that the whole business task succeeded.
      this.record(pending, 'returned')
      this.finish(pending, result)
    } catch {
      if (this.closed) {
        return
      }
      this.fail(
        pending,
        'studio_permission_execution_unverifiable: review the original owner; do not replay'
      )
    }
  }

  private record(
    pending: Pending,
    phase: 'not_started' | 'claimed' | 'returned' | 'unverifiable'
  ): boolean {
    return recordOriginalPermissionExecution(
      this.deps.repository,
      pending.action,
      pending.roomId,
      pending.entry?.attentionId,
      phase
    )
  }

  private hold(pending: Pending): void {
    const item = this.deps.repository
      .listAttentionItems(pending.roomId)
      .find((entry) => entry.id === pending.entry?.attentionId)
    if (item) {
      this.deps.repository.putAttentionItem({
        ...item,
        category: 'human_required',
        status: 'open',
        updatedAt: new Date().toISOString()
      })
    }
  }

  private finish(pending: Pending, result: NativeSessionToolResult): void {
    this.pending.delete(pending.action.actionId)
    try {
      if (pending.planUse) {
        this.deps.approvals.completePlanUse(pending.planUse, pending.action, result)
        this.deps.approvals.reconcilePlans()
      }
    } catch {
      console.error('[studio-permissions] plan result audit requires review')
    } finally {
      pending.resolve(result)
    }
  }

  private fail(pending: Pending, text: string): void {
    try {
      this.record(pending, pending.claimAttempted ? 'unverifiable' : 'not_started')
      this.hold(pending)
    } catch {
      console.error('[studio-permissions] original action audit requires review')
    } finally {
      this.finish(pending, denied(text))
    }
  }
}
