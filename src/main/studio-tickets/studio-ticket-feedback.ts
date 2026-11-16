import { createHash } from 'node:crypto'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import {
  DEFAULT_TICKET_FEEDBACK_ROUTES,
  type StudioTicketFeedbackEvent
} from '../../shared/studio-ticket-feedback'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { studioTicketEventId } from './studio-ticket-event-identity'
import { currentRoomEventDeliveries } from '../room-v2/room-v2-current-deliveries'
import { resolveStudioTicketFeedbackRecipients } from './studio-ticket-feedback-recipients'
import {
  recordStudioTicketFeedback,
  type StudioTicketFeedbackNotice
} from './studio-ticket-feedback-notifications'
import {
  observeStudioTicketFeedback,
  routineFeedbackIsQuiet,
  type StudioTicketExecutionFeedbackFacts,
  type StudioTicketFeedbackObservation
} from './studio-ticket-feedback-observations'

const labels: Record<StudioTicketFeedbackEvent, string> = {
  ticket_created: '工单已建立',
  ticket_dispatched: '工单已交接',
  execution_started: '原执行已建立派发记录',
  execution_failed: '原执行失败',
  execution_blocked: '工作等待或受阻',
  execution_interrupted: '原宿主报告中断',
  execution_unverifiable: '执行状态未确认',
  execution_unresponsive: '等待进度',
  execution_reported: '结果引用已记录',
  execution_report_missing: '等待报告',
  review_pending: '等待原审批',
  review_rework: '交付已退回',
  review_accepted: '验收完成',
  task_delivered: '已提交交付',
  ticket_closed: '工单已关闭'
}
type Dependencies = {
  store: Pick<StudioTicketStore, 'list' | 'subscribe'>
  rooms: RoomV2Repository
  organization: StudioOrganizationReader
  subscribeOrganization?: (changed: () => void) => () => void
  now?: () => Date
}

function leadRoleIdOf(
  snapshot: ReturnType<StudioOrganizationReader>,
  ticket: StudioTicket,
  unitLead: string | null | undefined
): string | null | undefined {
  return (
    unitLead ??
    (ticket.unitId
      ? snapshot.organizationUnits.find((entry) => entry.id === ticket.unitId)?.leadRoleId
      : undefined)
  )
}

/** Original ticket, Room and WP6 records own facts; this adapter adds no notification/state store. */
export class StudioTicketFeedback {
  readExecution?: (ticketId: string) => StudioTicketExecutionFeedbackFacts | null
  onPending?: () => void
  private readonly subscriptions: (() => void)[] = []
  private closed = false
  private reconciling = false
  constructor(private readonly deps: Dependencies) {}

  start(): void {
    if (this.closed || this.subscriptions.length) {
      return
    }
    this.subscriptions.push(
      this.deps.store.subscribe(() => this.reconcile()),
      this.deps.rooms.subscribeRoomEvents(null, () => this.reconcile())
    )
    if (this.deps.subscribeOrganization) {
      this.subscriptions.push(this.deps.subscribeOrganization(() => this.reconcile()))
    }
    this.reconcile()
  }

  close(): void {
    this.closed = true
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe()
    }
  }

  hasPendingFeedback(): boolean {
    if (this.closed) {
      return false
    }
    return this.deps.store.list().some((ticket) => {
      try {
        const plan = this.plan(ticket)
        const roomId = plan.roomId
        return (
          !!roomId &&
          plan.notices.some(
            (notice) =>
              !this.deps.rooms.getEventByIdempotencyKey(notice.roomId ?? roomId, notice.key)
          )
        )
      } catch {
        return false
      }
    })
  }

  reconcile(): void {
    if (this.closed || this.reconciling) {
      return
    }
    this.reconciling = true
    try {
      for (const ticket of this.deps.store.list()) {
        try {
          const plan = this.plan(ticket)
          for (const observation of plan.observations) {
            this.recordState(ticket, observation)
          }
          if (!plan.roomId) {
            continue
          }
          const now = (this.deps.now?.() ?? new Date()).getTime()
          for (const notice of plan.notices) {
            if (notice.dueAt !== null && now < notice.dueAt) {
              continue
            }
            recordStudioTicketFeedback({
              repository: this.deps.rooms,
              roomId: notice.roomId ?? plan.roomId,
              correlationId: ticket.ticketId,
              source: { kind: 'ticket', id: ticket.ticketId },
              notice,
              at: new Date(now).toISOString()
            })
          }
        } catch {
          console.warn('[studio] ticket feedback source unavailable', { ticketId: ticket.ticketId })
        }
      }
    } finally {
      this.reconciling = false
    }
    if (this.hasPendingFeedback()) {
      this.onPending?.()
    }
  }

  private plan(ticket: StudioTicket) {
    const snapshot = this.deps.organization()
    const unit = snapshot.organizationUnits.find(
      (row) =>
        row.kind !== 'group' &&
        (ticket.unitId ? row.id === ticket.unitId : row.name === ticket.department)
    )
    const requestedRoom = ticket.dispatch?.roomId ?? unit?.roomId ?? null
    const roomId =
      requestedRoom && this.deps.rooms.getRoom(requestedRoom)?.status === 'active'
        ? requestedRoom
        : null
    const dispatchEvent = ticket.dispatch
      ? this.deps.rooms.getEventById(ticket.dispatch.roomId, ticket.dispatch.eventId)
      : null
    const rework =
      ticket.dispatch && ticket.returns > 0
        ? this.deps.rooms.getEventById(
            ticket.dispatch.roomId,
            studioTicketEventId(ticket.ticketId, `returned-${ticket.returns}`)
          )
        : null
    const accepted = ticket.dispatch
      ? this.deps.rooms.getEventById(
          ticket.dispatch.roomId,
          studioTicketEventId(ticket.ticketId, 'accepted')
        )
      : null
    const observations = observeStudioTicketFeedback({
      ticket,
      dispatchEvent,
      reworkAt: rework?.createdAt,
      acceptedAt: accepted?.createdAt,
      execution: this.readExecution?.(ticket.ticketId) ?? null,
      ...(ticket.execution?.mode !== 'workflow' && ticket.dispatch
        ? {
            directDelivery: currentRoomEventDeliveries(
              this.deps.rooms.listDeliveries(ticket.dispatch.eventId)
            ).find((delivery) => delivery.agentId === ticket.dispatch?.leadAgentId)
          }
        : {})
    })
    const notices: StudioTicketFeedbackNotice[] = []
    const routes = ticket.feedbackRoutes?.length
      ? ticket.feedbackRoutes
      : DEFAULT_TICKET_FEEDBACK_ROUTES
    if (!roomId) {
      return { roomId, observations, notices }
    }
    const members = this.deps.rooms.listMembers(roomId)
    for (const observation of observations) {
      if (routineFeedbackIsQuiet(ticket, observation.event)) {
        continue
      }
      for (const rule of routes.filter((route) => route.event === observation.event)) {
        const targets = resolveStudioTicketFeedbackRecipients(
          snapshot,
          ticket.projectId,
          // A ticket for the top group has no non-group unit, but its lead still decides who
          // supervises it.
          ticket.assignee?.roleId ?? leadRoleIdOf(snapshot, ticket, unit?.leadRoleId) ?? '',
          {
            includeSupervisor: rule.includeSupervisor,
            targets: rule.targetRoleIds.map((roleId) => ({ roleId, agentId: null }))
          }
        )
        for (const target of targets) {
          const inTicketRoom =
            !!target.agentId &&
            members.some(
              (member) => member.agentId === target.agentId && member.status === 'active'
            )
          // A holder outside the ticket Room is reached in their own unit's Room, not dropped.
          const ownRoomId =
            target.agentId && !inTicketRoom
              ? this.memberRoomOf(snapshot, target.roleId, target.agentId, roomId)
              : null
          const recipient = inTicketRoom || ownRoomId ? target.agentId : null
          const identity =
            recipient ?? (target.operator ? 'operator' : `unavailable-role:${target.roleId}`)
          const key = `ticket-feedback:${createHash('sha256')
            .update(
              JSON.stringify([
                ticket.ticketId,
                observation.event,
                observation.evidenceKey,
                identity
              ])
            )
            .digest('hex')}`
          notices.push({
            key,
            recipient,
            ...(ownRoomId ? { roomId: ownRoomId } : {}),
            dueAt:
              rule.afterSeconds === undefined
                ? null
                : Date.parse(observation.since) + rule.afterSeconds * 1000,
            body: `工单反馈：${ticket.title}\n${labels[observation.event]}\n${observation.detail}${recipient || target.operator ? '' : `\n${unreachablePostNotice(snapshot, target)}`}\n工单：${ticket.ticketId}`
          })
        }
      }
    }
    return { roomId, observations, notices }
  }

  private memberRoomOf(
    snapshot: ReturnType<StudioOrganizationReader>,
    roleId: string,
    agentId: string,
    excludeRoomId: string
  ): string | null {
    const unitId = snapshot.roles.find((role) => role.id === roleId)?.organizationUnitId
    const unitRoomId = snapshot.organizationUnits.find((unit) => unit.id === unitId)?.roomId
    if (!unitRoomId || unitRoomId === excludeRoomId) {
      return null
    }
    if (this.deps.rooms.getRoom(unitRoomId)?.status !== 'active') {
      return null
    }
    const isMember = this.deps.rooms
      .listMembers(unitRoomId)
      .some((member) => member.agentId === agentId && member.status === 'active')
    return isMember ? unitRoomId : null
  }

  private recordState(ticket: StudioTicket, observation: StudioTicketFeedbackObservation): void {
    this.deps.rooms.runtimeEvents.append({
      kind: 'ticket',
      objectId: `ticket-lifecycle:${createHash('sha256')
        .update(JSON.stringify([ticket.ticketId, observation.event, observation.evidenceKey]))
        .digest('hex')}`,
      ticketId: ticket.ticketId,
      roomId: ticket.dispatch?.roomId ?? null,
      agentId: ticket.dispatch?.leadAgentId ?? null,
      state: observation.event,
      reason: observation.event === 'execution_blocked' ? ticket.waitingReason : null,
      level:
        observation.event === 'execution_failed'
          ? 'error'
          : observation.event === 'execution_blocked'
            ? 'warn'
            : 'info',
      at: observation.since
    })
  }
}

/**
 * Says which post could not be told and what would make it reachable, in the organization's own
 * words. Why not the bare role id and reason code: the reader of a Room cannot act on
 * `unit-group-…-post-chief (not_in_room)`, only on which post, why, and where to fix it.
 */
function unreachablePostNotice(
  snapshot: ReturnType<StudioOrganizationReader>,
  target: { roleId: string; agentId: string | null; reason?: string }
): string {
  const role = snapshot.roles.find((item) => item.id === target.roleId)
  const unit = snapshot.organizationUnits.find((item) => item.id === role?.organizationUnitId)
  const post = [unit?.name, role?.name].filter(Boolean).join(' · ') || target.roleId
  if (target.agentId) {
    return `通知没有送达：「${post}」的持有人不在本群，其所在单位${unit ? `「${unit.name}」` : ''}也没有可用的群。请给该单位绑定一个包含持有人的群，或把持有人加进本群。`
  }
  return `通知没有送达：「${post}」没有人担任（${target.reason ?? '岗位空缺'}）。请先任命该岗位的持有人。`
}
