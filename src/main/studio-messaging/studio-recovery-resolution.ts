import type { RoomRecoveryDecision } from '../room-v2/room-v2-abandon-recovery'
import { isDeepStrictEqual } from 'node:util'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioExecutionReviews } from './studio-execution-reviews'

type Dependencies = ConstructorParameters<typeof StudioExecutionReviews>[0]
/** The original approval authenticates the decision; the original execution owner applies it. */
export async function performRecoveryResolution(
  deps: Dependencies,
  request: RoomV2Event,
  decision: RoomV2Event
) {
  const reference = request.recoveryReference
  if (!reference) {
    return
  }
  const id = `${request.id}:recovery-result`
  if (deps.repository.getEventById(request.roomId, id)) {
    return
  }
  let summary = '未执行；保留原负责人核实。'
  try {
    const attention = deps.repository
      .listAttentionItems(request.roomId)
      .find((item) => item.source.kind === 'event' && item.source.id === request.id)
    if (!attention || decision.approvalRecord?.requestId !== request.id) {
      throw new Error('studio_recovery_decision_invalid')
    }
    const assertCurrent = () => {
      if (
        !isDeepStrictEqual(deps.repository.getEventById(request.roomId, decision.id), decision) ||
        decision.causationId !== request.id ||
        decision.approvalRecord?.kind !== 'unknown_result'
      ) {
        throw new Error('studio_recovery_decision_invalid')
      }
      if (
        decision.actor.kind === 'agent' &&
        !deps.approvals.canDecide(request.roomId, attention.id, decision.actor.id)
      ) {
        throw new Error('studio_recovery_decider_changed')
      }
    }
    assertCurrent()
    const current =
      reference.kind === 'room_native'
        ? deps.owner.nativeRecoveryReference(reference.roomId, reference.attentionId)
        : deps.privateSource?.reference(reference)
    if (!isDeepStrictEqual(current, reference)) {
      throw new Error('studio_recovery_source_changed')
    }
    if (decision.approvalRecord?.decision === 'approve') {
      if (decision.actor.kind !== 'agent' && decision.actor.kind !== 'operator') {
        throw new Error('studio_recovery_decision_invalid')
      }
      const hostDecision: RoomRecoveryDecision = {
        actor: { kind: decision.actor.kind, id: decision.actor.id },
        note: `WP16 决定：${decision.id}`,
        assertCurrent
      }
      if (reference.kind === 'room_native') {
        await deps.owner.abandonNativeDelivery(
          reference.roomId,
          reference.attentionId,
          hostDecision
        )
        const attention = deps.repository.getAttentionItem(reference.roomId, reference.attentionId)
        const delivery =
          attention?.source.kind === 'delivery'
            ? deps.repository.getDeliveryById(attention.source.id)
            : null
        const resolution = delivery?.recoveryResolution
        summary = resolution?.released
          ? `已放弃原结果；执行状态 ${resolution.executionState}，${resolution.executionState === 'unverifiable' ? '未证实空闲，按负责人决定解除围栏' : '原负责人确认退出'}。`
          : '放弃请求已记录；原执行仍未确认退出，围栏保留。'
      } else {
        if (!deps.privateSource) {
          throw new Error('studio_private_execution_review_unavailable')
        }
        const item = await deps.privateSource.abandon(reference, hostDecision)
        summary = item.recoveryResolution?.released
          ? `已放弃原结果；执行状态 ${item.recoveryResolution.executionState}，记录已保留，不重发。`
          : '原执行仍在运行，围栏保留。'
      }
    }
  } catch (error) {
    const code =
      error instanceof Error && /^(?:studio|room|native)_[a-z0-9_]+$/.test(error.message)
        ? error.message
        : 'studio_recovery_resolution_unverifiable'
    summary = `恢复决定未能完成：${code}；保留原负责人状态，不重发。`
  }
  deps.repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: request.roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio-recovery' },
    correlationId: request.id,
    causationId: decision.id,
    replyToMessageId: request.id,
    sourceRef: { kind: 'approval', id: request.id },
    body: `恢复处理结果：${summary}\n决定人：${decision.actor.id}；原决定：${decision.id}`,
    createdAt: new Date().toISOString()
  })
}
