import { STUDIO_OPERATIONS_DEPARTMENT, type StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { resolveStudioOrganizationRole } from '../../shared/studio-organization-read'
import type { StudioTicketWorkspaces } from '../studio-workspaces/studio-ticket-workspaces'
import { ticketDispatchText } from './studio-ticket-text'
import { chiefRoomKey } from './studio-chief'

export function readStudioTicketDispatchTarget(
  input: {
    rooms: Pick<RoomV2Repository, 'getRoom' | 'listMembers'> &
      Partial<Pick<RoomV2Repository, 'getRoomByIdempotencyKey'>>
    organization: StudioOrganizationReader
  },
  ticket: Pick<StudioTicket, 'unitId' | 'department' | 'assignee' | 'projectId'>
) {
  const snapshot = input.organization()
  // The company root is addressed only by id: a routine for the 总管 post lands in its Room.
  const unit = snapshot.organizationUnits.find((entry) =>
    ticket.unitId
      ? entry.id === ticket.unitId && (entry.kind !== 'group' || entry.parentId === null)
      : entry.kind !== 'group' &&
        (entry.name.trim() === ticket.department.trim() ||
          // Why: inspection tickets name no unit; a renamed department must still receive them.
          (ticket.department === STUDIO_OPERATIONS_DEPARTMENT && entry.function === 'operations'))
  )
  const targetRoleId = ticket.assignee?.roleId ?? unit?.leadRoleId
  const roleBelongsToUnit =
    !ticket.assignee ||
    snapshot.roles.some(
      (role) => role.id === ticket.assignee?.roleId && role.organizationUnitId === unit?.id
    )
  const lead =
    targetRoleId && roleBelongsToUnit
      ? resolveStudioOrganizationRole(snapshot, {
          roleId: targetRoleId,
          projectId: ticket.projectId ?? unit?.projectId ?? null
        })
      : null
  const unitRoomId =
    unit?.roomId ??
    (unit?.kind === 'group'
      ? (input.rooms.getRoomByIdempotencyKey?.(chiefRoomKey(unit.id))?.id ?? null)
      : null)
  const roomId =
    unitRoomId && input.rooms.getRoom(unitRoomId)?.status === 'active' ? unitRoomId : null
  const leadAgentId =
    lead?.ok &&
    roomId &&
    input.rooms
      .listMembers(roomId)
      .some((member) => member.agentId === lead.agentId && member.status === 'active')
      ? lead.agentId
      : null
  const waitingReason: StudioTicket['waitingReason'] = !unit
    ? 'department_missing'
    : !roomId
      ? 'room_missing'
      : !leadAgentId
        ? ticket.assignee
          ? 'post_vacant'
          : 'lead_missing'
        : null
  return { unit, roomId, leadAgentId, waitingReason }
}

export function dispatchStudioTicket(
  input: {
    store: StudioTicketStore
    rooms: Pick<RoomV2Repository, 'getRoom' | 'listMembers'>
    organization: StudioOrganizationReader
    workspaces: StudioTicketWorkspaces | null
    eventId(ticket: StudioTicket, suffix: string): string
    stamp(): string
    post(
      roomId: string,
      agentId: string | readonly string[],
      ticket: StudioTicket,
      suffix: string,
      text: string
    ): void
  },
  ticket: StudioTicket
): StudioTicket {
  if (ticket.status !== 'waiting') {
    return ticket
  }
  const { unit, roomId, leadAgentId, waitingReason } = readStudioTicketDispatchTarget(input, ticket)
  if (waitingReason || !unit || !roomId || !leadAgentId) {
    return ticket.waitingReason === waitingReason
      ? ticket
      : input.store.update(ticket.ticketId, (current) => ({
          ...current,
          waitingReason,
          updatedAt: input.stamp()
        }))
  }
  const workspaceWait =
    ticket.projectRef && !input.workspaces
      ? 'workspace_unavailable'
      : input.workspaces?.prepare(ticket, leadAgentId)
  if (workspaceWait) {
    return input.store.update(ticket.ticketId, (current) =>
      current.status === 'waiting'
        ? {
            ...current,
            waitingReason: workspaceWait,
            updatedAt: input.stamp()
          }
        : current
    )
  }
  const eventId = input.eventId(ticket, 'dispatch')
  const next = input.store.update(ticket.ticketId, (current) =>
    current.status !== 'waiting'
      ? current
      : {
          ...current,
          status: 'open',
          waitingReason: null,
          unitId: unit.id,
          projectId: current.projectId ?? unit.projectId ?? null,
          dispatch: { roomId, eventId, leadAgentId },
          updatedAt: input.stamp()
        }
  )
  if (next.dispatch?.eventId === eventId) {
    input.post(
      roomId,
      next.execution?.mode === 'workflow' ? [] : leadAgentId,
      next,
      'dispatch',
      ticketDispatchText(next)
    )
  }
  return next
}
