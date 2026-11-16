import type { StudioExternalTaskSource } from '../../shared/studio-external-task-ticket'
import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import {
  studioApprovalRequestId,
  studioApprovalAttentionId,
  studioApprovalDecisionId
} from '../studio-messaging/studio-approval-attention'
import { isDeepStrictEqual } from 'node:util'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicket } from '../../shared/studio-ticket'
export function readExternalTicket(
  store: Pick<StudioTicketStore, 'get'>,
  ticketId: string
): StudioTicket & { source: Extract<StudioTicket['source'], { kind: 'external_issue' }> } {
  const ticket = store.get(ticketId)
  if (!ticket || ticket.source.kind !== 'external_issue') {
    throw new Error('studio_external_task_ticket_missing')
  }
  return { ...ticket, source: ticket.source }
}

export function assertExternalWritebackArtifacts(
  ticket: StudioTicket,
  readReference?: (refId: string) => unknown
) {
  for (const reference of ticket.artifacts ?? []) {
    if (!isDeepStrictEqual(readReference?.(reference.refId), reference)) {
      throw new Error('studio_external_writeback_artifact_source_changed')
    }
  }
}

export function assertOriginalExternalWritebackDecision(
  repository: Pick<RoomV2Repository, 'getEventById'>,
  request: RoomV2Event,
  decision: RoomV2Event,
  outcome: 'approve' | 'decline'
) {
  const action = request.externalWritebackAction
  if (!action) {
    throw new Error('studio_external_writeback_decision_denied')
  }
  const attentionId = studioApprovalAttentionId(action.attemptId)
  if (
    request.actor.kind !== 'operator' ||
    request.actor.id !== ROOM_LOCAL_OPERATOR_ID ||
    decision.actor.kind !== 'operator' ||
    decision.actor.id !== ROOM_LOCAL_OPERATOR_ID ||
    request.id !== studioApprovalRequestId(action.attemptId) ||
    decision.id !== studioApprovalDecisionId(attentionId) ||
    request.roomId !== action.roomId ||
    decision.roomId !== action.roomId ||
    decision.causationId !== request.id ||
    decision.sourceRef?.kind !== 'approval' ||
    decision.sourceRef.id !== `${outcome}:${attentionId}` ||
    !isDeepStrictEqual(repository.getEventById(request.roomId, request.id), request) ||
    !isDeepStrictEqual(repository.getEventById(decision.roomId, decision.id), decision)
  ) {
    throw new Error('studio_external_writeback_decision_denied')
  }
  return action
}

export function reserveExternalWriteback(
  store: Pick<StudioTicketStore, 'update'>,
  attempt: StudioExternalWritebackAttempt,
  decisionId: string,
  now: string,
  assertCurrent: () => void
) {
  store.update(attempt.action.ticketId, (current) => {
    assertCurrent()
    const latest = current.externalWritebacks?.find(
      (a) => a.action.attemptId === attempt.action.attemptId
    )
    if (latest?.status !== 'pending') {
      throw new Error('studio_external_writeback_attempt_reserved')
    }
    return {
      ...current,
      externalWritebacks: current.externalWritebacks?.map((a) =>
        a === latest
          ? { ...a, status: 'sending', approvalDecisionId: decisionId, updatedAt: now }
          : a
      )
    }
  })
}
export function blockExternalWriteback(
  store: Pick<StudioTicketStore, 'update'>,
  attempt: StudioExternalWritebackAttempt,
  now: string
) {
  store.update(attempt.action.ticketId, (current) => ({
    ...current,
    externalWritebacks: current.externalWritebacks?.map((a) =>
      a.action.attemptId === attempt.action.attemptId && a.status === 'pending'
        ? { ...a, status: 'blocked', blocker: 'preflight_unverifiable', updatedAt: now }
        : a
    )
  }))
}

/** Project selection and display labels are provenance; provider scope plus immutable item ID is identity. */
export function externalTaskIdentity(source: StudioExternalTaskSource) {
  const identity = source.context.providerIdentity
  if (!identity) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  const target =
    identity.provider === 'github'
      ? [
          identity.host?.toLowerCase() ?? 'github.com',
          identity.owner.toLowerCase(),
          identity.repo.toLowerCase()
        ]
      : identity.provider === 'gitlab'
        ? [
            identity.webUrl ? new URL(identity.webUrl).origin : null,
            identity.projectId ?? `${identity.namespace}/${identity.project}`
          ]
        : identity.provider === 'linear'
          ? [identity.workspaceId]
          : [identity.siteId]
  return [source.context.provider, source.context.hostId, target, source.providerItemId]
}
