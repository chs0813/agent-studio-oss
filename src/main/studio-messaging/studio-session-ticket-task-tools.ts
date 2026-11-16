import { z } from 'zod'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import {
  TicketMemberTaskCreateSchema,
  TicketMemberTaskReviewSchema
} from '../../shared/studio-ticket-member-task'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { TicketTaskHost } from '../workflow/workflow-review-ticket-dispatch'

/**
 * Ticket member tasks from the lead's own session. The ticket is the authority: the owner checks
 * the caller is the ticket's current lead on every step. Results still flow to the lead's Room
 * conversation in the ticket's Room, so the coordinator is that Room binding, re-read on each
 * check. Tasks without a ticket keep needing a Room turn (human grant and three participants).
 */
export const sessionTicketTaskTools = [
  {
    name: STUDIO_TOOL_NAMES.createReviewTask,
    description:
      'As the lead of an open department ticket, create a persistent member task on it from this session. Omit reviewerRoleId for lead review; specifying a reviewer keeps independent cross-system review before lead acceptance. The result arrives in the ticket Room and wakes you there.',
    inputSchema: z.toJSONSchema(TicketMemberTaskCreateSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.reviewMemberTask,
    description:
      'As the ticket lead, accept, return or cancel a member task from this session. Include the exact task round and a concrete review note. Repeating the same decision is idempotent.',
    inputSchema: z.toJSONSchema(TicketMemberTaskReviewSchema)
  }
]

const SESSION_TASK_TOOLS = new Set<string>(sessionTicketTaskTools.map((tool) => tool.name))

type Participant = {
  systemId: string
  sessionId: string
  roomBinding: {
    agentId: string
    membershipEpoch: number
    capabilityEpoch: number
    claimId: string
    ownerRef: string
  }
}

/** Only the ticket fields that decide the task Room and who may review a contract. */
type SessionTaskTicket = Pick<StudioTicket, 'ticketId' | 'taskContractIds'> & {
  dispatch: Pick<NonNullable<StudioTicket['dispatch']>, 'roomId' | 'leadAgentId'> | null
}

type SessionTaskOwnerCall = (input: unknown, host: TicketTaskHost) => Promise<unknown>

export type SessionTicketTaskDependencies = {
  tasks: { createFromTicket?: SessionTaskOwnerCall; reviewMemberTask?: SessionTaskOwnerCall }
  tickets: () => readonly SessionTaskTicket[]
  participant: (roomId: string, agentId: string) => Participant
  homeRoomId: (agentId: string) => string | null
}

/** The ticket's Room for its dispatched lead, otherwise the Agent's home Room. */
function ticketTaskRoom(
  deps: SessionTicketTaskDependencies,
  agentId: string,
  ticketId: string | undefined
) {
  const ticket = ticketId ? deps.tickets().find((entry) => entry.ticketId === ticketId) : undefined
  return ticket?.dispatch?.leadAgentId === agentId
    ? ticket.dispatch.roomId
    : deps.homeRoomId(agentId)
}

function sessionTicketTaskHost(
  deps: SessionTicketTaskDependencies,
  agentId: string,
  roomId: string,
  request: NativeSessionToolRequest
): TicketTaskHost {
  const read = () => {
    try {
      return deps.participant(roomId, agentId)
    } catch {
      throw new Error(
        'studio_task_room_binding_missing: open the ticket Room conversation once before dispatching from this session'
      )
    }
  }
  const start = read()
  if (start.systemId !== request.binding.agent) {
    throw new Error('studio_task_caller_changed')
  }
  return {
    authorization: {
      roomId,
      agentId,
      provider: start.systemId,
      sessionId: start.sessionId,
      // The session call stands in for the Room turn; the claim fields bind the coordinator.
      turnId: request.turnId,
      callId: request.callId,
      wakeId: `session:${request.callId}`,
      eventId: `session:${request.callId}`,
      membershipEpoch: start.roomBinding.membershipEpoch,
      capabilityEpoch: start.roomBinding.capabilityEpoch,
      claimId: start.roomBinding.claimId,
      ownerRef: start.roomBinding.ownerRef
    },
    assertCurrent: () => {
      const now = read()
      if (
        !request.isCurrent() ||
        now.sessionId !== start.sessionId ||
        now.roomBinding.claimId !== start.roomBinding.claimId ||
        now.roomBinding.ownerRef !== start.roomBinding.ownerRef ||
        now.roomBinding.membershipEpoch !== start.roomBinding.membershipEpoch ||
        now.roomBinding.capabilityEpoch !== start.roomBinding.capabilityEpoch
      ) {
        throw new Error('studio_task_caller_changed')
      }
    }
  }
}

/** Returns null for tools this module does not own. */
export async function executeSessionTicketTaskTool(
  deps: SessionTicketTaskDependencies,
  agentId: string,
  tool: string,
  args: unknown,
  request: NativeSessionToolRequest
) {
  if (!SESSION_TASK_TOOLS.has(tool)) {
    return null
  }
  if (tool === STUDIO_TOOL_NAMES.createReviewTask) {
    const parsed = TicketMemberTaskCreateSchema.safeParse(args)
    if (!parsed.success) {
      return {
        success: false,
        text: 'studio_task_ticket_required: from a session, member tasks need ticketId; tasks without a ticket are created in a Room turn'
      }
    }
    const roomId = ticketTaskRoom(deps, agentId, parsed.data.ticketId)
    if (!roomId || !deps.tasks.createFromTicket) {
      return { success: false, text: 'studio_home_room_missing' }
    }
    const host = sessionTicketTaskHost(deps, agentId, roomId, request)
    const saved = await deps.tasks.createFromTicket(parsed.data, host)
    return { success: true, text: `${JSON.stringify(saved)}\n[任务结果会出现在 Room ${roomId}]` }
  }
  const review = TicketMemberTaskReviewSchema.parse(args)
  const owner = deps
    .tickets()
    .find(
      (ticket) =>
        ticket.dispatch?.leadAgentId === agentId &&
        ticket.taskContractIds.includes(review.contractId)
    )
  const roomId = owner?.dispatch?.roomId ?? deps.homeRoomId(agentId)
  if (!roomId || !deps.tasks.reviewMemberTask) {
    return { success: false, text: 'studio_home_room_missing' }
  }
  const host = sessionTicketTaskHost(deps, agentId, roomId, request)
  return { success: true, text: JSON.stringify(await deps.tasks.reviewMemberTask(review, host)) }
}
