import { isDeepStrictEqual } from 'node:util'
import { TicketDeliverSchema, type StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { TicketCaller } from './studio-ticket-service'
import { ticketDeliveryText } from './studio-ticket-text'

export function deliverStudioTicket(
  deps: {
    store: StudioTicketStore
    stamp(): string
    readReference?: (refId: string) => unknown
    post(roomId: string, agentId: string, ticket: StudioTicket, step: string, body: string): void
    requesterForRoutine?: (unitId: string) => StudioTicket['requester']
    /** Who holds the ticket's post now; a replaced lead hands open tickets to the new holder. */
    currentLead?: (ticket: StudioTicket) => string | null
  },
  caller: TicketCaller,
  input: unknown
): StudioTicket {
  const request = TicketDeliverSchema.parse(input)
  const ticket = deps.store.update(request.ticketId, (current) => {
    if (
      current.approvalOwner === 'wp16' ||
      current.execution?.mode === 'workflow' ||
      current.status !== 'open' ||
      caller.kind !== 'agent' ||
      current.dispatch?.roomId !== caller.roomId ||
      (current.dispatch.leadAgentId !== caller.agentId &&
        deps.currentLead?.(current) !== caller.agentId)
    ) {
      throw new Error('studio_ticket_deliver_denied')
    }
    for (const reference of request.artifacts ?? []) {
      if (!isDeepStrictEqual(deps.readReference?.(reference.refId), reference)) {
        throw new Error('studio_ticket_artifact_source_unverifiable')
      }
    }
    let requester = current.requester
    if (current.routine && requester.kind === 'operator' && deps.requesterForRoutine) {
      try {
        requester = deps.requesterForRoutine(current.routine.unitId)
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== 'studio_routine_supervisor_unavailable'
        ) {
          throw error
        }
      }
    }
    return {
      ...current,
      requester,
      dispatch: { ...current.dispatch, leadAgentId: caller.agentId },
      status: current.routine?.review === 'auto' ? 'accepted' : 'delivered',
      report: request.report,
      ...(request.artifacts === undefined ? {} : { artifacts: request.artifacts }),
      updatedAt: deps.stamp()
    }
  })
  if (ticket.requester.kind === 'agent') {
    deps.post(
      ticket.requester.roomId,
      ticket.requester.agentId,
      ticket,
      ticket.returns === 0 ? 'delivered' : `delivered-${ticket.returns}`,
      ticketDeliveryText(ticket)
    )
  }
  return ticket
}

/** Closes a routine run that never reached its department so the next scheduled run can open. */
export function settleSupersededRoutine(
  store: Pick<StudioTicketStore, 'update'>,
  ticketId: string,
  note: string,
  at: string
): void {
  store.update(ticketId, (current) => ({
    ...current,
    status: 'accepted',
    reviewNote: note,
    updatedAt: at
  }))
}
