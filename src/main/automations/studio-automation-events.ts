import { resolveApprovalSuperiorPost } from '../studio-messaging/studio-approval-reporting-line'
import { recordStudioTicketFeedback } from '../studio-tickets/studio-ticket-feedback-notifications'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import {
  StudioAutomationEventSchema,
  matchesStudioAutomationEvent,
  type StudioAutomationEvent
} from '../../shared/studio-automation'
import type { Store } from '../persistence'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { AutomationRunWriter } from './automation-run-writer'
import type { StudioAutomationActions } from './studio-automation-actions'

export async function deliverAutomationEvent(deps: {
  event: unknown
  store: Pick<
    Store,
    | 'listAutomations'
    | 'listAutomationRuns'
    | 'assertAutomationOwnerFence'
    | 'automationOwnerPrecondition'
  >
  runs: AutomationRunWriter
  actions: StudioAutomationActions | null
  dispatch: (automation: Automation, run: AutomationRun) => Promise<AutomationRun>
}): Promise<AutomationRun[]> {
  const event = StudioAutomationEventSchema.parse(deps.event)
  const source =
    event.type === 'external_issue'
      ? event.sourceId
      : event.type === 'webhook'
        ? event.key
        : event.ticketId
  const eventKey = `${event.type}:${source}:${event.eventId}`
  const result: AutomationRun[] = []
  for (const automation of deps.store.listAutomations()) {
    if (!automation.enabled || !matchesStudioAutomationEvent(automation.trigger, event)) {
      continue
    }
    deps.store.assertAutomationOwnerFence({
      id: automation.id,
      operation: 'execute',
      expectedOwner: deps.store.automationOwnerPrecondition(automation.id) ?? undefined
    })
    const existing = deps.store
      .listAutomationRuns(automation.id)
      .find((run) => run.eventKey === eventKey)
    if (existing) {
      result.push(existing)
      continue
    }
    if (automation.action && automation.action.type !== 'prompt_agent') {
      const run = await deps.actions?.evaluate(
        automation,
        event.occurredAt,
        deps.runs,
        false,
        eventKey
      )
      if (run) {
        result.push(run)
      }
    } else {
      const run = deps.runs.createRun(automation, event.occurredAt, 'event', eventKey)
      result.push(await deps.dispatch(automation, run))
    }
  }
  return result
}

/** Uses the original ticket notification owner; initial retained state is a baseline, not an event. */
export function subscribeTicketAutomationEvents(
  tickets: Pick<StudioTicketService, 'list' | 'subscribe'>,
  deliver: (event: StudioAutomationEvent) => Promise<unknown>
): () => void {
  const statuses = new Map(tickets.list().map((ticket) => [ticket.ticketId, ticket.status]))
  return tickets.subscribe(() => {
    for (const ticket of tickets.list()) {
      const previous = statuses.get(ticket.ticketId)
      statuses.set(ticket.ticketId, ticket.status)
      if (
        previous === ticket.status ||
        (ticket.status !== 'accepted' && ticket.status !== 'delivered')
      ) {
        continue
      }
      void deliver({
        type: 'ticket',
        eventId: `${ticket.ticketId}:${ticket.status}:${ticket.updatedAt}`,
        occurredAt: Date.parse(ticket.updatedAt),
        ticketId: ticket.ticketId,
        event: ticket.status,
        kind: ticket.kind
      }).catch((error) => console.error('[automations] ticket event failed', error))
    }
  })
}

/** The retained run is the source of truth even if no business ticket could be created. */
export function recordAutomationActionFailure(
  deps: { rooms?: RoomV2Repository; organization: () => StudioOrganizationSnapshot },
  automation: Automation,
  run: AutomationRun
) {
  const { rooms } = deps
  if (!rooms) {
    return
  }
  const organization = deps.organization()
  const action = run.action ?? automation.action
  if (!action || action.type === 'prompt_agent' || !run.error) {
    return
  }
  const actionTarget = action.target
  const subjectRoleId =
    actionTarget.kind === 'role'
      ? actionTarget.roleId
      : (organization.organizationUnits.find((unit) => unit.id === actionTarget.unitId)
          ?.leadRoleId ?? '')
  const unitId =
    actionTarget.kind === 'department'
      ? actionTarget.unitId
      : organization.roles.find((role) => role.id === actionTarget.roleId)?.organizationUnitId
  const unit = organization.organizationUnits.find((item) => item.id === unitId)
  const context = {
    organization,
    requesterId: '',
    requesterRoleId: subjectRoleId,
    projectId: unit?.projectId ?? null
  }
  const excluded: string[] = []
  let target = resolveApprovalSuperiorPost(context, excluded)
  let destination: string | null = null
  while (target) {
    const current = target
    const superiorUnit = organization.roles.find(
      (role) => role.id === current.roleId
    )?.organizationUnitId
    const ownRoomId = organization.organizationUnits.find(
      (item) => item.id === superiorUnit
    )?.roomId
    destination =
      [ownRoomId, unit?.roomId].find(
        (id) =>
          id &&
          rooms.getRoom(id)?.status === 'active' &&
          rooms
            .listMembers(id)
            .some((member) => member.agentId === current.agentId && member.status === 'active')
      ) ?? null
    if (destination) {
      break
    }
    excluded.push(target.agentId)
    target = resolveApprovalSuperiorPost(context, excluded)
  }
  if (!target) {
    const chiefRoomId = organization.organizationUnits.find(
      (item) => item.kind === 'group' && item.parentId === null
    )?.roomId
    destination =
      [chiefRoomId, unit?.roomId].find((id) => id && rooms.getRoom(id)?.status === 'active') ?? null
  }
  if (!destination) {
    return
  } // The original run still retains the error if organization Room configuration is absent.
  const recipient = target?.agentId ?? null
  const reason = /^[a-z][a-z0-9_]{1,239}$/.test(run.error)
    ? run.error
    : 'automation_action_waiting_for_owner'
  recordStudioTicketFeedback({
    repository: rooms,
    roomId: destination,
    correlationId: run.id,
    source: { kind: 'automation', id: run.id },
    notice: {
      key: `automation-failure:${run.id}:${recipient ?? 'operator'}`,
      recipient,
      dueAt: null,
      body: `定时任务遇阻：${automation.name}
运行：${run.id}
原因：${reason}。
请查看原自动化运行记录；这里只通知，没有另建工单或重放原任务。`
    },
    at: new Date().toISOString()
  })
}
