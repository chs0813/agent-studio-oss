import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { TicketCaller } from './studio-ticket-service'

/** Record a member task the lead created for this ticket; only the lead, while it is open. */
export function linkStudioTicketTask(
  store: Pick<StudioTicketStore, 'update'>,
  stamp: () => string,
  caller: TicketCaller,
  ticketId: string,
  contractId: string
): void {
  store.update(ticketId, (current) => {
    if (
      current.execution?.mode === 'workflow' ||
      current.status !== 'open' ||
      caller.kind !== 'agent' ||
      current.dispatch?.roomId !== caller.roomId ||
      current.dispatch.leadAgentId !== caller.agentId
    ) {
      throw new Error('studio_ticket_link_denied')
    }
    return current.taskContractIds.includes(contractId)
      ? current
      : {
          ...current,
          taskContractIds: [...current.taskContractIds, contractId],
          updatedAt: stamp()
        }
  })
}
