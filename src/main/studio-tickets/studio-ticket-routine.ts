import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { StudioTicket } from '../../shared/studio-ticket'
import { resolveStudioTicketFeedbackRecipients } from './studio-ticket-feedback-recipients'
import { readStudioTicketDispatchTarget } from './studio-ticket-dispatch'
import { currentRoomEventDeliveries } from '../room-v2/room-v2-current-deliveries'
import { settleSupersededRoutine } from './studio-ticket-delivery'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

export function supersedeStudioRoutine(
  store: StudioTicketStore,
  rooms: Partial<Pick<RoomV2Repository, 'listDeliveries'>>,
  ticketId: string,
  note: string,
  at: string
): boolean {
  const ticket = store.get(ticketId)
  if (ticket && isStudioTicketQuotaPaused(rooms, ticket)) {
    return false
  }
  settleSupersededRoutine(store, ticketId, note, at)
  return true
}

export function isStudioTicketQuotaPaused(
  rooms: Partial<Pick<RoomV2Repository, 'listDeliveries'>>,
  ticket: StudioTicket
): boolean {
  return (
    !!ticket.dispatch &&
    currentRoomEventDeliveries(rooms.listDeliveries?.(ticket.dispatch.eventId) ?? []).some(
      (delivery) =>
        delivery.agentId === ticket.dispatch?.leadAgentId &&
        delivery.status === 'held' &&
        delivery.reason === 'quota_exhausted'
    )
  )
}

export function readRoutineTicketRequester(
  snapshot: StudioOrganizationSnapshot,
  rooms: Pick<RoomV2Repository, 'getRoom' | 'listMembers'> &
    Partial<Pick<RoomV2Repository, 'getRoomByIdempotencyKey'>>,
  unitId: string,
  subject?: { roleId?: string; projectId: string | null }
): StudioTicket['requester'] {
  const unit = snapshot.organizationUnits.find((entry) => entry.id === unitId)
  const projectId = subject?.projectId ?? unit?.projectId ?? null
  const [superior] = resolveStudioTicketFeedbackRecipients(
    snapshot,
    projectId,
    subject?.roleId ?? unit?.leadRoleId ?? '',
    { includeSupervisor: true, targets: [] }
  )
  if (!superior) {
    return { kind: 'operator' }
  }
  const role = snapshot.roles.find((entry) => entry.id === superior.roleId)
  const target = readStudioTicketDispatchTarget(
    { organization: () => snapshot, rooms },
    {
      unitId: role?.organizationUnitId ?? null,
      department: '',
      projectId,
      assignee: { kind: 'role', roleId: superior.roleId }
    }
  )
  if (!target.roomId || !target.leadAgentId) {
    throw new Error('studio_routine_supervisor_unavailable')
  }
  return { kind: 'agent', roomId: target.roomId, agentId: target.leadAgentId }
}
