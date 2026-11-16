import { StudioExternalTaskTickets } from '../studio-external-task-tickets/external-task-tickets'
import { StudioOrganizationAdmin } from './studio-organization-admin'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { hireStaff, type HireDependencies } from './studio-ticket-hire'
import { StudioTicketRequests } from './studio-ticket-requests'
import { StudioTicketService } from './studio-ticket-service'
import { StudioTicketFeedback } from './studio-ticket-feedback'
import { StudioTicketSessionRotation } from './studio-ticket-session-rotation'
import { forwardRoomFaultsToOperations } from './studio-fault-forward'
import { startStudioTicketDeadlineInspection } from './studio-ticket-deadlines'

type Directory = Omit<HireDependencies, 'addMember'>

/**
 * Tickets travel through Room messages, so they share the Room's repository and delivery. Hiring
 * also needs the directory writer; a host without one still gets tickets and proposals.
 */
export function composeStudioTickets(
  runtime: RoomV2Runtime,
  kernel: CollaborationKernelRepository,
  organization: StudioOrganizationReader,
  directory: Directory | null,
  subscribeOrganization?: (changed: () => void) => () => void
): StudioTicketService {
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms: runtime.repository,
    organization,
    readReference: (refId) => kernel.getReference(refId),
    deliver: (event, agentId) => runtime.deliver(event, agentId)
  })
  tickets.externalTasks = new StudioExternalTaskTickets({
    store: kernel.tickets,
    tickets,
    readReference: (refId) => kernel.getReference(refId)
  })
  const rooms = new RoomV2ProductService(runtime.repository, {
    listAgents: () => directory?.agents() ?? []
  })
  tickets.requests = new StudioTicketRequests({
    store: kernel.tickets,
    tickets,
    rooms: runtime.repository,
    organization,
    hire: (ticket) => {
      if (!directory) {
        throw new Error('studio_hire_unavailable')
      }
      return hireStaff(
        {
          ...directory,
          addMember: (roomId, agentId) =>
            void rooms.setMember({
              roomId,
              agentId,
              present: true,
              idempotencyKey: `hire-member-${roomId}-${agentId}`
            })
        },
        ticket
      )
    }
  })
  if (directory) {
    tickets.organizationAdmin = new StudioOrganizationAdmin({
      ...directory,
      organization,
      handOverTickets: (input) => tickets.handOverLead(input),
      setRoomMember: (roomId, agentId, present) =>
        void rooms.setMember({
          roomId,
          agentId,
          present,
          idempotencyKey: `handover-member-${roomId}-${agentId}-${present ? 'in' : 'out'}-${Date.now()}`
        })
    })
  }
  tickets.cleanups.push(
    forwardRoomFaultsToOperations({
      directMessages: kernel.directMessages,
      repository: runtime.repository,
      organization,
      tickets,
      store: kernel.tickets,
      ...(subscribeOrganization ? { subscribeOrganization } : {})
    })
  )
  tickets.feedback = new StudioTicketFeedback({
    store: kernel.tickets,
    rooms: runtime.repository,
    organization,
    ...(subscribeOrganization ? { subscribeOrganization } : {})
  })
  tickets.feedback.start()
  tickets.cleanups.push(startStudioTicketDeadlineInspection(runtime.automationTicks, tickets))
  tickets.cleanups.push(
    new StudioTicketSessionRotation({
      tickets,
      members: (roomId) => runtime.repository.listMembers(roomId),
      renew: (roomId, agentId) => runtime.renewMemberConversation(roomId, agentId)
    }).start()
  )
  return tickets
}
