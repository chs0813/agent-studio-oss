import {
  readRoutineTicketRequester,
  supersedeStudioRoutine,
  isStudioTicketQuotaPaused
} from './studio-ticket-routine'
import { inspectStudioTicketDeadlines } from './studio-ticket-deadlines'
import type { StudioConfigEffect } from '../studio-staffing/studio-config-effect'
import type { StudioExternalTaskTickets } from '../studio-external-task-tickets/external-task-tickets'
import { dispatchStudioTicket, readStudioTicketDispatchTarget } from './studio-ticket-dispatch'
import type { StudioTicketWorkspaces } from '../studio-workspaces/studio-ticket-workspaces'
import type { StudioOrganizationAdmin } from './studio-organization-admin'
import { createHash } from 'node:crypto'
import type { DecisionMemo } from '../../shared/studio-decision-memo'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import {
  TICKET_MAX_RETURNS,
  TicketReviewSchema,
  type StudioTicket
} from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { postStudioTicketVerdict } from './studio-ticket-verdict-notices'
import type { StudioTicketRequests } from './studio-ticket-requests'
import type { StudioModelTierSessions } from '../studio-staffing/studio-model-tier-sessions'
import type { StudioStaffingRequests } from '../studio-staffing/studio-staffing-requests'
import type { StudioMemberWorkspaceHost } from '../studio-workspaces/studio-member-workspace'
import type { StudioAgentMessaging } from '../studio-messaging/studio-agent-messaging'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import type { StudioTicketApprovals } from './studio-ticket-approvals'
import type { StudioExecutionReviews } from '../studio-messaging/studio-execution-reviews'
import type { StudioAgentSessionSettingsService } from '../studio-staffing/studio-agent-session-settings'
import { expireMissingDepartment, type StaleWaitingDeps } from './studio-ticket-stale-waiting'
import { handOverTicketLeads } from './studio-ticket-handover'
import { reassignStudioTicket } from './studio-ticket-reassign'
import { linkStudioTicketTask } from './studio-ticket-link'
import { deliverStudioTicket } from './studio-ticket-delivery'
import {
  readStudioTicketProject,
  type StudioTicketProjectSource
} from './studio-ticket-project-ref'
import { studioTicketEventId } from './studio-ticket-event-identity'
import type { StudioTicketFeedback } from './studio-ticket-feedback'

type Rooms = Pick<RoomV2Repository, 'appendEvent' | 'getRoom' | 'listMembers' | 'getEventById'> &
  Partial<Pick<RoomV2Repository, 'listDeliveries'>>
export type TicketCaller = { kind: 'operator' } | { kind: 'agent'; roomId: string; agentId: string }

type Dependencies = {
  store: StudioTicketStore
  rooms: Rooms
  organization: StudioOrganizationReader
  deliver: (event: RoomV2Event, agentId: string) => Promise<unknown>
  now?: () => Date
  readReference?: (refId: string) => unknown
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/**
 * Tickets between departments. A ticket reaches its department as a message to the lead in the
 * department's Room; the lead delivers with a report; the requester accepts or returns it. A
 * department that does not exist yet keeps its tickets waiting until it does.
 */
export class StudioTicketService {
  private readonly now: () => Date
  /** The organization tickets are routed by; the 总管's assignments read it too. */
  readonly organization: StudioOrganizationReader
  /** Proposals and hire requests to the think tank; composed by the host beside this service. */
  requests: StudioTicketRequests | null = null
  /** Model and thinking level of Agents whose system keeps them in the native session. */
  agentSessionSettings: StudioAgentSessionSettingsService | null = null
  organizationAdmin: StudioOrganizationAdmin | null = null
  /** Moves a member's default directory for their lead; composed by the host with the Store. */
  memberWorkspaces: StudioMemberWorkspaceHost | null = null
  /** Puts Agents' sessions on their model tier; composed by the host with the directory. */
  modelTiers: StudioModelTierSessions | null = null
  configEffect: StudioConfigEffect | null = null
  /** The efficiency department's tier proposals, decided by the think tank. */
  staffing: StudioStaffingRequests | null = null
  /** Rooms and messages Agents open themselves; composed by the host beside the tickets. */
  messaging: StudioAgentMessaging | null = null
  /** The operator's approval queue for spending, publishing and irreversible actions. */
  approvals: StudioApprovalQueue | null = null
  ticketApprovals: StudioTicketApprovals | null = null
  executionReviews: StudioExecutionReviews | null = null

  workspaces: StudioTicketWorkspaces | null = null
  projectSource: StudioTicketProjectSource | null = null
  feedback: StudioTicketFeedback | null = null
  externalTasks: StudioExternalTaskTickets | null = null
  /** Subscriptions owned by the host composition, released with the service. */
  readonly cleanups: (() => void)[] = []
  private readonly staleWaiting: StaleWaitingDeps

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date())
    this.organization = deps.organization
    this.staleWaiting = {
      store: deps.store,
      now: this.now,
      stamp: () => this.stamp(),
      post: (...args) => this.post(...args)
    }
  }

  list(roomId?: string): StudioTicket[] {
    return this.deps.store.list(roomId)
  }

  subscribe = (listener: () => void) => this.deps.store.subscribe(listener)

  close(): void {
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup()
    }
    this.feedback?.close()
    this.messaging?.close()
    this.workspaces?.close()
  }

  /** One ticket per memo item, confirmed by the moderator who wrote the memo. */
  openFromMemo(input: {
    roomId: string
    eventId: string
    moderatorAgentId: string
    memo: DecisionMemo
  }): StudioTicket[] {
    const at = this.now().toISOString()
    return input.memo.items.map((item, index) => {
      const { ticket } = this.deps.store.create({
        schemaVersion: 1,
        ticketId: `ticket-${hash(`${input.roomId}:${input.eventId}:${index}`)}`,
        kind: 'work',
        hire: null,
        staffing: null,
        parentTicketId: null,
        title: item.title,
        goal: item.goal,
        acceptance: item.acceptance,
        priority: 'normal',
        department: item.department,
        unitId: null,
        projectId: null,
        requester: { kind: 'agent', roomId: input.roomId, agentId: input.moderatorAgentId },
        source: { kind: 'memo', roomId: input.roomId, eventId: input.eventId, item: index },
        status: 'waiting',
        waitingReason: 'department_missing',
        returns: 0,
        dispatch: null,
        report: null,
        reviewNote: null,
        taskContractIds: [],
        createdAt: at,
        updatedAt: at
      })
      return ticket.status === 'waiting' ? this.dispatch(ticket) : ticket
    })
  }

  /** Record a ticket built elsewhere, such as a routine run, and send it to its department. */
  open(input: StudioTicket): StudioTicket {
    readStudioTicketProject(input, this.projectSource)
    const { ticket } = this.deps.store.create(input)
    return ticket.status === 'waiting' ? this.dispatch(ticket) : ticket
  }

  requesterForRoutine(unitId: string) {
    return readRoutineTicketRequester(this.deps.organization(), this.deps.rooms, unitId)
  }

  supersedeRoutine(ticketId: string, note: string): boolean {
    return supersedeStudioRoutine(this.deps.store, this.deps.rooms, ticketId, note, this.stamp())
  }

  isQuotaPaused(ticket: StudioTicket): boolean {
    return isStudioTicketQuotaPaused(this.deps.rooms, ticket)
  }

  inspectDeadlines(): void {
    inspectStudioTicketDeadlines(this.deps, this, this.now().getTime())
  }

  /** Retry every waiting ticket, as after a department, its Room or its lead was set up. */
  dispatchWaiting(): StudioTicket[] {
    return this.deps.store
      .list()
      .filter((ticket) => ticket.status === 'waiting')
      .map((ticket) => expireMissingDepartment(this.staleWaiting, this.dispatch(ticket)))
  }

  deliver(caller: TicketCaller, input: unknown): StudioTicket {
    return deliverStudioTicket(
      {
        requesterForRoutine: this.requesterForRoutine.bind(this),
        store: this.deps.store,
        stamp: this.stamp.bind(this),
        readReference: this.deps.readReference,
        post: this.post.bind(this),
        currentLead: (ticket) => readStudioTicketDispatchTarget(this.deps, ticket).leadAgentId
      },
      caller,
      input
    )
  }

  /** The requester, or the operator at any time, accepts or returns a delivery. */
  review(caller: TicketCaller, input: unknown): StudioTicket {
    const request = TicketReviewSchema.parse(input)
    const returned = request.verdict === 'return'
    const ticket = this.deps.store.update(request.ticketId, (current) => {
      const requester =
        caller.kind === 'operator' ||
        (current.requester.kind === 'agent' &&
          current.requester.roomId === caller.roomId &&
          current.requester.agentId === caller.agentId)
      const reviewable =
        current.status === 'delivered' ||
        (caller.kind === 'operator' && current.status === 'escalated')
      if (current.approvalOwner === 'wp16' || !requester || !reviewable) {
        throw new Error('studio_ticket_review_denied')
      }
      if (returned && !request.note) {
        throw new Error('studio_ticket_return_note_required')
      }
      const returns = current.returns + (returned ? 1 : 0)
      return {
        ...current,
        status: !returned
          ? 'accepted'
          : caller.kind === 'agent' && returns > TICKET_MAX_RETURNS
            ? 'escalated'
            : 'open',
        returns,
        reviewNote: returned ? request.note : current.reviewNote,
        updatedAt: this.stamp()
      }
    })
    postStudioTicketVerdict(this, ticket)
    return ticket
  }

  /** The operator moves an unfinished ticket to another department's lead. */
  reassign(input: unknown): StudioTicket {
    return reassignStudioTicket(
      {
        store: this.deps.store,
        target: (ticket) => readStudioTicketDispatchTarget(this.deps, ticket),
        stamp: this.stamp.bind(this),
        post: this.post.bind(this)
      },
      input
    )
  }

  /** A post changed hands: unfinished tickets its previous holder led move to the new holder. */
  handOverLead(input: { roleId: string; fromAgentId: string; toAgentId: string }): string[] {
    return handOverTicketLeads(
      {
        store: this.deps.store,
        organization: this.organization,
        stamp: this.stamp.bind(this),
        post: this.post.bind(this)
      },
      input
    )
  }

  /** Record a member task the lead created for this ticket; only the lead, while it is open. */
  linkTask(caller: TicketCaller, ticketId: string, contractId: string): void {
    linkStudioTicketTask(this.deps.store, () => this.stamp(), caller, ticketId, contractId)
  }

  private dispatch(ticket: StudioTicket): StudioTicket {
    return dispatchStudioTicket(
      {
        ...this.deps,
        workspaces: this.workspaces,
        eventId: this.eventId.bind(this),
        stamp: this.stamp.bind(this),
        post: this.post.bind(this)
      },
      ticket
    )
  }

  /** Write a ticket's message into a Room for the given members; a proposal opens a discussion. */
  post(
    roomId: string,
    agentId: string | readonly string[],
    ticket: StudioTicket,
    step: string,
    body: string,
    source: 'ticket' | 'proposal' = 'ticket'
  ): void {
    const targets = typeof agentId === 'string' ? [agentId] : [...agentId]
    const id = this.eventId(ticket, step)
    const existing = this.deps.rooms.getEventById(roomId, id)
    const { event, replayed } = this.deps.rooms.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId,
      type: 'message',
      actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
      ...(targets.length ? { targetAgentIds: targets } : {}),
      intentHash: `ticket-intent-${hash(id)}`,
      correlationId: ticket.ticketId,
      body,
      sourceRef: { kind: source, id: ticket.ticketId },
      createdAt: existing?.createdAt ?? this.stamp()
    })
    for (const target of replayed ? [] : targets) {
      void this.deps
        .deliver(event, target)
        .then(
          () => this.feedback?.reconcile(),
          () => this.feedback?.reconcile()
        )
        .catch(() => undefined)
    }
  }

  private eventId(ticket: StudioTicket, step: string): string {
    return studioTicketEventId(ticket.ticketId, step)
  }

  private stamp(): string {
    return this.now().toISOString()
  }
}
