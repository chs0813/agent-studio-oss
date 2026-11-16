import { isDeepStrictEqual } from 'node:util'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import type { StudioExecutionReviews } from './studio-execution-reviews'
import { studioApprovalRequestId } from './studio-approval-attention'
import { nativeRecoveryRequestKey } from './studio-recovery-request'

type Dependencies = ConstructorParameters<typeof StudioExecutionReviews>[0]
/** Later completed native work supersedes an unknown business result, never proves native exit. */
export async function supersedeObsoleteRecovery(
  deps: Dependencies,
  reference: StudioExecutionReviewReference
): Promise<boolean> {
  const source =
    reference.kind === 'room_native'
      ? deps.repository.getEventById(reference.roomId, reference.eventId)
      : null
  const privateSource =
    reference.kind === 'native_queue' ? deps.privateSource?.originalRequest(reference) : null
  const after = source?.createdAt ?? privateSource?.createdAt
  if (!after) {
    return false
  }
  const evidence = deps.repository
    .listRooms()
    .flatMap((room) => deps.repository.listLatestMemberDeliveries(room.id))
    .find(
      (delivery) =>
        ['completed', 'working'].includes(delivery.status) &&
        delivery.agentId === reference.agentId &&
        delivery.transport === 'native_session' &&
        !!delivery.nativeTurnId &&
        Date.parse(delivery.updatedAt) > Date.parse(after) &&
        (reference.kind !== 'room_native' || delivery.wakeId !== reference.wakeId)
    )
  if (!evidence) {
    return false
  }
  const requestId = studioApprovalRequestId(nativeRecoveryRequestKey(reference))
  const assertCurrent = () => {
    if (!isDeepStrictEqual(evidence, deps.repository.getDeliveryById(evidence.id))) {
      throw new Error('studio_recovery_evidence_changed')
    }
    const route = deps.approvals.previewPolicyRoute({
      category: 'unknown_result',
      agentId: reference.agentId,
      roomId: reference.roomId,
      requestId,
      recoverySuperseded: true,
      ...(reference.kind === 'native_queue' ? { resourceProjectId: reference.projectId } : {})
    })
    if (route?.mode !== 'auto') {
      throw new Error('studio_recovery_auto_denied')
    }
  }
  try {
    assertCurrent()
  } catch {
    return false
  }
  const decision = {
    actor: { kind: 'system' as const, id: 'studio-recovery' },
    resolution: 'superseded' as const,
    evidenceEventId: evidence.id,
    assertCurrent
  }
  if (reference.kind === 'room_native') {
    await deps.owner.abandonNativeDelivery(reference.roomId, reference.attentionId, decision)
  } else {
    if (!deps.privateSource) {
      return false
    }
    await deps.privateSource.abandon(reference, decision)
  }
  const request = deps.repository.getEventById(reference.roomId, requestId)
  if (request) {
    deps.approvals.closeRecoveryRequest(
      request,
      `原结果已被后续原生活动 ${evidence.id} 取代；不重发原消息。`
    )
  }
  return true
}
