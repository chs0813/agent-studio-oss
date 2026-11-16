import {
  readExternalTicket,
  assertExternalWritebackArtifacts,
  assertOriginalExternalWritebackDecision,
  reserveExternalWriteback,
  blockExternalWriteback
} from './external-task-ticket-source'
import { reconcileExternalWritebacks } from './external-task-writeback-reconciliation'
import { randomUUID } from 'node:crypto'
import {
  StudioExternalWritebackActionSchema,
  StudioExternalWritebackRequestSchema,
  type StudioExternalWritebackAction,
  type StudioExternalWritebackAttempt,
  type StudioExternalWritebackPreview
} from '../../shared/studio-external-task-writeback'
import { StudioExternalTaskReadSchema } from '../../shared/studio-external-task-ticket'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { studioApprovalRequestId } from '../studio-messaging/studio-approval-attention'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { externalTaskHash } from './external-task-hash'
import type { StudioExternalTaskTickets } from './external-task-tickets'

type Dependencies = {
  store: Pick<StudioTicketStore, 'get' | 'update' | 'list'>
  source: Pick<StudioExternalTaskTickets, 'readSource' | 'readPullRequest'>
  queue: StudioApprovalQueue
  repository: Pick<RoomV2Repository, 'getEventById'>
  mutate: (attempt: StudioExternalWritebackAttempt) => Promise<void | { accepted: boolean }>
  readReference?: (refId: string) => unknown
  now?: () => Date
}
export const externalDeliveryHash = (ticket: StudioTicket) =>
  externalTaskHash([ticket.report, ticket.artifacts ?? []])
const sourceHash = (ticket: StudioTicket) => externalTaskHash([ticket.source, ticket.projectRef])

/** Durable attempts live with their ticket. Sending is reserved before the provider can receive bytes. */
export class StudioExternalTaskWritebacks {
  private readonly pending = new Set<Promise<void>>()
  constructor(private readonly deps: Dependencies) {
    deps.queue.registerExternalWritebackOwner({
      externalWritebackSource: (action) => this.readAction(action),
      externalWritebackDecided: (request, decision, outcome) =>
        this.track(this.apply(request, decision, outcome)),
      externalWritebackReconcile: () => this.track(this.reconcile(undefined, true))
    })
  }
  preview(raw: unknown): StudioExternalWritebackPreview {
    const { ticketId } = StudioExternalTaskReadSchema.parse(raw)
    const ticket = this.ticket(ticketId)
    return { deliveryHash: externalDeliveryHash(ticket), attempts: ticket.externalWritebacks ?? [] }
  }
  async request(raw: unknown) {
    const input = StudioExternalWritebackRequestSchema.parse(raw)
    const ticket = this.ticket(input.ticketId)
    assertExternalWritebackArtifacts(ticket, this.deps.readReference)
    if (
      !['delivered', 'accepted'].includes(ticket.status) ||
      !ticket.report ||
      externalDeliveryHash(ticket) !== input.expectedDeliveryHash
    ) {
      throw new Error('studio_external_writeback_delivery_changed')
    }
    const snapshot = await this.deps.source.readSource({ ticketId: ticket.ticketId })
    const prior = ticket.externalWritebacks?.find(
      (a) =>
        a.action.roomId === input.roomId &&
        a.action.deliveryHash === input.expectedDeliveryHash &&
        a.action.sourceHash === sourceHash(ticket) &&
        externalTaskHash(a.intent) === externalTaskHash(input.action)
    )
    if (prior) {
      return this.deps.queue.requestExternalWriteback(prior.action)
    }
    const attemptId = randomUUID()
    let body = ''
    let expectedState: StudioExternalWritebackAttempt['expectedState']
    if (input.action.kind === 'comment') {
      body = input.action.summary
      if (input.action.pullRequestId) {
        const pr = await this.deps.source.readPullRequest(
          ticket.ticketId,
          input.action.pullRequestId
        )
        body += `\n\nPR: ${pr.source.url}`
      }
      body += `\n\n[Studio writeback: ${attemptId}]`
    }
    if (input.action.kind === 'set_state') {
      const stateId = input.action.stateId
      const option = snapshot.stateOptions?.find((s) => s.id === stateId)
      if (!option || !snapshot.stateId) {
        throw new Error('studio_external_writeback_state_unavailable')
      }
      if (snapshot.stateId === option.resultStateId) {
        throw new Error('studio_external_writeback_state_already_current')
      }
      expectedState = { id: option.resultStateId, name: option.name }
    }
    const at = this.stamp()
    const action: StudioExternalWritebackAction = {
      kind: 'external_task_writeback',
      ticketId: ticket.ticketId,
      attemptId,
      roomId: input.roomId,
      sourceHash: sourceHash(ticket),
      deliveryHash: input.expectedDeliveryHash,
      actionHash: externalTaskHash([input.action, body, expectedState ?? null])
    }
    const attempt: StudioExternalWritebackAttempt = {
      action,
      source: ticket.source,
      intent: input.action,
      body,
      ...(expectedState ? { expectedState } : {}),
      status: 'pending',
      createdAt: at,
      updatedAt: at,
      approvalRequestId: studioApprovalRequestId(attemptId)
    }
    let chosen = attempt
    this.deps.store.update(ticket.ticketId, (current) => {
      const duplicate = current.externalWritebacks?.find(
        (a) =>
          a.action.roomId === action.roomId &&
          a.action.deliveryHash === action.deliveryHash &&
          a.action.sourceHash === action.sourceHash &&
          externalTaskHash(a.intent) === externalTaskHash(input.action)
      )
      if (duplicate) {
        chosen = duplicate
        return current
      }
      if (
        sourceHash(current) !== action.sourceHash ||
        externalDeliveryHash(current) !== action.deliveryHash
      ) {
        throw new Error('studio_external_writeback_source_changed')
      }
      if ((current.externalWritebacks?.length ?? 0) >= 100) {
        throw new Error('studio_external_writeback_attempt_limit')
      }
      return {
        ...current,
        externalWritebacks: [...(current.externalWritebacks ?? []), attempt],
        updatedAt: at
      }
    })
    return this.deps.queue.requestExternalWriteback(chosen.action)
  }
  readAction(raw: StudioExternalWritebackAction) {
    const action = StudioExternalWritebackActionSchema.parse(raw)
    const ticket = this.ticket(action.ticketId)
    assertExternalWritebackArtifacts(ticket, this.deps.readReference)
    const attempt = ticket.externalWritebacks?.find((a) => a.action.attemptId === action.attemptId)
    if (
      !attempt ||
      externalTaskHash(attempt.action) !== externalTaskHash(action) ||
      externalTaskHash(attempt.source) !== externalTaskHash(ticket.source) ||
      externalTaskHash([attempt.intent, attempt.body, attempt.expectedState ?? null]) !==
        action.actionHash ||
      sourceHash(ticket) !== action.sourceHash ||
      externalDeliveryHash(ticket) !== action.deliveryHash ||
      !['delivered', 'accepted'].includes(ticket.status)
    ) {
      throw new Error('studio_external_writeback_source_changed')
    }
    return { action, attempt, projectId: ticket.projectId }
  }
  async settle() {
    await Promise.all(this.pending)
  }
  reconcile(ticketId?: string, startUnstarted = false) {
    return reconcileExternalWritebacks(
      this.deps,
      (attempt) => this.readback(attempt),
      (request, decision, outcome) => this.apply(request, decision, outcome),
      { ticketId, startUnstarted }
    )
  }

  private ticket(ticketId: string) {
    return readExternalTicket(this.deps.store, ticketId)
  }

  private track(promise: Promise<void>) {
    this.pending.add(promise)
    void promise.catch(() => undefined).finally(() => this.pending.delete(promise))
  }
  private async apply(request: RoomV2Event, decision: RoomV2Event, outcome: 'approve' | 'decline') {
    const action = assertOriginalExternalWritebackDecision(
      this.deps.repository,
      request,
      decision,
      outcome
    )
    const existing = this.deps.store
      .get(action.ticketId)
      ?.externalWritebacks?.find((a) => a.action.attemptId === action.attemptId)
    if (
      !existing ||
      externalTaskHash(existing.action) !== externalTaskHash(action) ||
      existing.status !== 'pending'
    ) {
      return
    }
    const attempt = existing
    if (outcome === 'decline') {
      this.update(attempt, { status: 'declined', approvalDecisionId: decision.id })
      return
    }
    try {
      this.readAction(action)
      const snapshot = await this.deps.source.readSource({ ticketId: action.ticketId })
      const stateIntent = attempt.intent
      if (
        stateIntent.kind === 'set_state' &&
        (!snapshot.stateId ||
          !snapshot.stateOptions?.some(
            (s) => s.id === stateIntent.stateId && s.resultStateId === attempt.expectedState?.id
          ))
      ) {
        throw new Error('studio_external_writeback_state_changed')
      }
      reserveExternalWriteback(this.deps.store, attempt, decision.id, this.stamp(), () => {
        this.readAction(action)
      })
    } catch {
      blockExternalWriteback(this.deps.store, attempt, this.stamp())
      return
    }
    try {
      const reserved = this.deps.store
        .get(action.ticketId)
        ?.externalWritebacks?.find((a) => a.action.attemptId === action.attemptId)
      if (!reserved) {
        throw new Error('studio_external_writeback_attempt_missing')
      }
      const result = await this.deps.mutate(reserved)
      if (result) {
        this.update(attempt, { providerAccepted: result.accepted })
      }
    } catch {
      /* A provider error cannot prove that no bytes were accepted. */
    }
    await this.readback(attempt)
  }
  private async readback(attempt: StudioExternalWritebackAttempt) {
    try {
      this.readAction(attempt.action)
      const snapshot = await this.deps.source.readSource({ ticketId: attempt.action.ticketId })
      const intent = attempt.intent
      if (
        intent.kind === 'set_state' &&
        this.deps.store
          .get(attempt.action.ticketId)
          ?.externalWritebacks?.find((a) => a.action.attemptId === attempt.action.attemptId)
          ?.providerAccepted &&
        snapshot.stateId === attempt.expectedState?.id
      ) {
        this.update(attempt, {
          status: 'confirmed',
          receipt: {
            id: snapshot.source.item.id,
            state: snapshot.stateId,
            url: snapshot.source.url
          }
        })
        return
      }
      if (intent.kind === 'comment') {
        const comment = snapshot.comments
          .slice(-100)
          .find((c) => c.body.trim() === attempt.body.trim())
        if (comment) {
          this.update(attempt, {
            status: 'confirmed',
            receipt: { id: comment.id, ...(comment.url ? { url: comment.url } : {}) }
          })
          return
        }
      }
    } catch {
      /* Keep the original attempt; a failed read is not permission to resend. */
    }
    this.update(attempt, { status: 'unverifiable' })
  }
  private update(
    attempt: StudioExternalWritebackAttempt,
    patch: Partial<StudioExternalWritebackAttempt>
  ) {
    this.deps.store.update(attempt.action.ticketId, (t) => ({
      ...t,
      externalWritebacks: t.externalWritebacks?.map((a) =>
        a.action.attemptId === attempt.action.attemptId &&
        (a.status !== 'confirmed' || patch.status === 'confirmed')
          ? { ...a, ...patch, updatedAt: this.stamp() }
          : a
      )
    }))
  }
  private stamp = () => (this.deps.now?.() ?? new Date()).toISOString()
}
