import { forwardStudioDeliveryFault } from './studio-delivery-fault-ticket'
import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketService } from './studio-ticket-service'
import {
  failedAttentionDelivery,
  roomDeliveryFailurePlan
} from '../room-v2/room-v2-delivery-failure-policy'
import { settleRoomFaultAlerts } from './studio-fault-alert-settlement'

type Dependencies = {
  directMessages?: StudioDirectMessageStore
  repository: RoomV2Repository
  organization: StudioOrganizationReader
  tickets: Pick<StudioTicketService, 'open' | 'requesterForRoutine'>
  store: StudioTicketStore
  subscribeOrganization?: (changed: () => void) => () => void
  now?: () => Date
}

/** Original delivery rows own retries; only permanent or exhausted failures become work tickets. */
export function forwardRoomFaultsToOperations(deps: Dependencies): () => void {
  const forward = (item: RoomV2AttentionItem) => {
    if (item.status !== 'open' || item.category !== 'delivery_failed') {
      return
    }
    const failed = failedAttentionDelivery(deps.repository, item)
    if (!failed || failed.status !== 'failed' || failed.batchDeliveryId) {
      return
    }
    const history = deps.repository.listDeliveries(failed.eventId)
    if (
      history.some(
        (row) => row.agentId === failed.agentId && row.previousAttemptId === failed.attemptId
      )
    ) {
      return
    }
    if (roomDeliveryFailurePlan(failed, history).kind !== 'permanent') {
      return
    }
    forwardStudioDeliveryFault(deps, {
      agentId: failed.agentId,
      reason: failed.reason ?? 'unverifiable',
      sourceId: failed.eventId,
      location: item.roomId,
      occurrence: { roomId: item.roomId, attentionId: item.id }
    })
  }
  const reconcileDirect = () => {
    for (const row of deps.directMessages?.listActive() ?? []) {
      if (!['failed', 'unknown'].includes(row.status)) {
        continue
      }
      forwardStudioDeliveryFault(deps, {
        agentId: row.toAgentId,
        reason: row.errorCode ?? 'unverifiable',
        sourceId: row.dmId,
        location: `私信 ${row.dmId}`,
        occurrence: { dmId: row.dmId }
      })
    }
  }
  const reconcile = () => {
    reconcileDirect()
    for (const room of deps.repository.listRooms()) {
      const attention = deps.repository
        .listAttentionItems(room.id, 'open')
        .filter((item) => item.category === 'delivery_failed')
      if (attention.length) {
        for (const success of deps.repository.listLatestMemberDeliveries(room.id, 'completed')) {
          settleRoomFaultAlerts(deps.repository, success)
        }
      }
      for (const item of deps.repository.listAttentionItems(room.id, 'open')) {
        forward(item)
      }
    }
  }
  const stopDirect = deps.directMessages?.subscribe(reconcileDirect)
  const stopAttention = deps.repository.attentionChanges.subscribe(forward)
  const stopEvents = deps.repository.runtimeEvents.subscribe((events) => {
    for (const event of events ?? []) {
      if (event.kind !== 'delivery' || event.state !== 'completed') {
        continue
      }
      const success = deps.repository.getDeliveryById(event.objectId)
      if (success) {
        settleRoomFaultAlerts(deps.repository, success)
      }
    }
  })
  const stopOrganization = deps.subscribeOrganization?.(reconcile)
  reconcile()
  return () => {
    stopDirect?.()
    stopAttention()
    stopEvents()
    stopOrganization?.()
  }
}
