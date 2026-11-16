import { decideSynchronousTicketApproval } from './studio-ticket-approved-sync'
import { adoptLegacyStaffingTickets } from './studio-ticket-legacy-approval'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { HireDecisionSchema, type StudioTicket } from '../../shared/studio-ticket'
import {
  recordTicketApprovalExecution,
  markTicketApprovalForReview
} from './studio-ticket-approval-decision'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { studioApprovalRequestId } from '../studio-messaging/studio-approval-requests'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-decisions'
import type { StudioStaffingRequests } from '../studio-staffing/studio-staffing-requests'
import type { StudioTicketRequests } from './studio-ticket-requests'
import type { StudioTicketApprovalPort } from './studio-ticket-approval-port'
import type { StudioTicketService, TicketCaller } from './studio-ticket-service'
import { ticketApprovalSourceHash } from './studio-ticket-approval-source'

type Agent = Extract<TicketCaller, { kind: 'agent' }>
type Running = { ticketId: string; promise?: Promise<StudioTicket> }
export type StudioTicketApprovalDependencies = {
  repository: RoomV2Repository
  store: StudioTicketStore
  approvals: StudioApprovalQueue
  tickets: Pick<StudioTicketService, 'post'>
  requests: StudioTicketRequests
  staffing: () => StudioStaffingRequests | null | undefined
}

/** WP16 owns decisions; these continuations observe the original hiring/staffing executors. */
export class StudioTicketApprovals {
  private readonly running = new Map<string, Running>()
  private readonly unregister: () => void
  private closed = false
  readonly port: StudioTicketApprovalPort

  constructor(private readonly deps: StudioTicketApprovalDependencies) {
    this.port = {
      request: (ticket) => this.request(ticket),
      decideHire: (caller, input) => this.decideHire(caller, input),
      decideStaffing: (caller, input) => this.decideStaffing(caller, input)
    }
    this.unregister = deps.approvals.registerTicketApprovalOwner({
      ticketApprovalSource: (id) => deps.store.get(id),
      ticketApprovalCanDecide: (request, actor) => {
        const action = request.ticketApprovalAction
        const current = action ? deps.store.get(action.ticketId) : null
        return (
          !this.closed &&
          !!action &&
          !!current &&
          ticketApprovalSourceHash(current) === action.sourceHash &&
          deps.requests.canDecideHiring(current, actor)
        )
      },
      ticketApprovalDecided: (request, decision) => this.apply(request, decision),
      ticketApprovalReconcile: () => this.reconcile()
    })
    deps.requests.approvalPort = this.port
    const staffing = deps.staffing()
    if (staffing) {
      staffing.approvalPort = this.port
    }
  }

  get hasActiveOperations(): boolean {
    return this.running.size > 0 || this.deps.requests.activeHireCount > 0
  }

  start(): void {
    adoptLegacyStaffingTickets(this.deps.store, (ticket) => this.request(ticket))
    for (const ticket of this.deps.store.list()) {
      if (
        ticket.approvalOwner !== 'wp16' ||
        (ticket.kind !== 'hire' && ticket.kind !== 'staffing' && ticket.kind !== 'proposal') ||
        (ticket.status !== 'open' && ticket.status !== 'waiting')
      ) {
        continue
      }
      try {
        if (
          ticket.kind !== 'proposal' &&
          ticket.dispatch &&
          !this.deps.repository.getEventById(ticket.dispatch.roomId, ticket.dispatch.eventId)
        ) {
          this.deps.tickets.post(
            ticket.dispatch.roomId,
            [],
            ticket,
            ticket.kind,
            `恢复原申请记录：${ticket.title}。审批与执行状态以原工单和统一审批记录为准。`
          )
        }
        this.request(ticket)
      } catch {
        console.warn('[studio-approvals] original ticket requires inspection')
      }
    }
  }

  close(): void {
    this.closed = true
    this.unregister()
    if (this.deps.requests.approvalPort === this.port) {
      this.deps.requests.approvalPort = undefined
    }
    const staffing = this.deps.staffing()
    if (staffing?.approvalPort === this.port) {
      staffing.approvalPort = undefined
    }
    // Existing original-owner operations are not cancelled or declared exited.
  }

  private request(ticket: StudioTicket) {
    if (this.closed) {
      throw new Error('studio_ticket_approval_owner_unavailable')
    }
    try {
      return this.deps.approvals.requestTicketApproval(ticket)
    } catch (cause) {
      if (ticket.approvalOwner === 'wp16') {
        this.inspect(ticket, this.requestEvent(ticket))
      }
      throw cause
    }
  }

  private decide(caller: Agent, input: unknown, kind: 'hire' | 'staffing') {
    if (this.closed) {
      throw new Error('studio_ticket_approval_owner_unavailable')
    }
    const decision = HireDecisionSchema.parse(input)
    const ticket = this.deps.store.get(decision.ticketId)
    if (ticket?.kind !== kind) {
      throw new Error(`studio_${kind}_decision_denied`)
    }
    if (ticket.approvalOwner !== 'wp16') {
      throw new Error('studio_ticket_original_execution_review_required')
    }
    const originalRequest = this.requestEvent(ticket)
    const attention =
      originalRequest &&
      this.deps.repository
        .listAttentionItems(originalRequest.roomId)
        .find((item) => item.source.id === originalRequest.id)
    if (!originalRequest || !attention) {
      throw new Error('studio_ticket_approval_request_unverifiable')
    }
    const entry = { roomId: originalRequest.roomId, attentionId: attention.id }
    this.deps.approvals.decide(
      {
        roomId: entry.roomId,
        attentionId: entry.attentionId,
        decision: decision.approve ? 'approve' : 'decline',
        ...(decision.note ? { note: decision.note } : {})
      },
      caller.agentId
    )
    const request = this.requestEvent(ticket)
    if (!request) {
      throw new Error('studio_ticket_approval_request_unverifiable')
    }
    return { request, ticket }
  }

  private async decideHire(caller: Agent, input: unknown): Promise<StudioTicket> {
    const { request, ticket } = this.decide(caller, input, 'hire')
    const promise = this.running.get(request.id)?.promise
    return promise ?? this.result(request, ticket.ticketId)
  }

  private decideStaffing(caller: Agent, input: unknown): StudioTicket {
    const { request, ticket } = this.decide(caller, input, 'staffing')
    return this.result(request, ticket.ticketId)
  }

  private requestEvent(ticket: StudioTicket) {
    return ticket.requester.kind === 'agent'
      ? this.deps.repository.getEventById(
          ticket.requester.roomId,
          studioApprovalRequestId(
            `ticket-approval:${ticket.ticketId}:${ticketApprovalSourceHash(ticket)}`
          )
        )
      : null
  }

  private result(request: RoomV2Event, ticketId: string): StudioTicket {
    const result = this.deps.repository.getEventById(request.roomId, `${request.id}:ticket-result`)
    const ticket = this.deps.store.get(ticketId)
    if (result?.ticketApprovalExecution?.state !== 'returned' || !ticket) {
      throw new Error('studio_ticket_execution_requires_review')
    }
    return ticket
  }

  private apply(request: RoomV2Event, decision: RoomV2Event): void {
    const action = request.ticketApprovalAction
    if (
      this.closed ||
      !action ||
      this.running.has(request.id) ||
      this.deps.repository.getEventById(request.roomId, `${request.id}:ticket-result`)
    ) {
      return
    }
    const running: Running = { ticketId: action.ticketId }
    this.running.set(request.id, running)
    let claimed = false
    try {
      if (this.deps.repository.getEventById(request.roomId, `${request.id}:ticket-claim`)) {
        claimed = true
        throw new Error('studio_ticket_original_execution_unverifiable')
      }
      const ticket = this.deps.store.get(action.ticketId)
      if (
        !ticket ||
        ticket.approvalOwner !== 'wp16' ||
        ticketApprovalSourceHash(ticket) !== action.sourceHash
      ) {
        throw new Error('studio_ticket_approval_source_changed')
      }
      if (action.kind === 'staffing' && !this.deps.staffing()) {
        return
      }
      claimed = true
      if (recordTicketApprovalExecution(this.deps.repository, request, decision, 'claimed')) {
        throw new Error('studio_ticket_approval_claim_exists')
      }
      if (action.kind === 'hire') {
        const operation = this.deps.requests
          .decideApprovedHire(ticket.ticketId, decision)
          .then((result) => {
            if (this.closed) {
              throw new Error('studio_ticket_approval_owner_closed')
            }
            recordTicketApprovalExecution(this.deps.repository, request, decision, 'returned')
            return result
          })
          .catch((cause) => {
            this.fail(request, decision, true)
            throw cause
          })
        running.promise = operation
        void operation
          .finally(() => {
            if (this.running.get(request.id) === running) {
              this.running.delete(request.id)
            }
          })
          .catch(() => undefined)
      } else {
        decideSynchronousTicketApproval(this.deps, ticket, decision)
        recordTicketApprovalExecution(this.deps.repository, request, decision, 'returned')
      }
    } catch {
      this.fail(request, decision, claimed)
    } finally {
      if (!running.promise) {
        this.running.delete(request.id)
      }
    }
  }

  private fail(request: RoomV2Event, decision: RoomV2Event, claimed: boolean): void {
    if (this.closed) {
      return
    }
    try {
      recordTicketApprovalExecution(
        this.deps.repository,
        request,
        decision,
        claimed ? 'unverifiable' : 'not_started'
      )
    } catch {
      console.warn('[studio-approvals] original ticket receipt requires review')
    }
    const action = request.ticketApprovalAction
    const ticket = action ? this.deps.store.get(action.ticketId) : null
    if (ticket) {
      this.inspect(ticket, request)
    }
  }

  private inspect(ticket: StudioTicket, request: RoomV2Event | null): void {
    markTicketApprovalForReview(
      this.deps.repository,
      this.deps.store,
      ticket,
      request,
      [...this.running.values()].some((run) => run.ticketId === ticket.ticketId)
    )
  }

  private reconcile(): void {
    if (this.closed) {
      return
    }
    for (const room of this.deps.repository
      .listRooms()
      .filter((room) => room.status === 'active')) {
      for (const item of this.deps.repository.listRoomApprovalRecovery(room.id, 'ticket')) {
        const request = this.deps.repository.getEventById(room.id, item.source.id)
        const decision = this.deps.repository.getEventById(
          room.id,
          studioApprovalDecisionId(item.id)
        )
        if (request && decision) {
          this.apply(request, decision)
        }
      }
    }
  }
}
