import { resolveApprovalSuperiorPost } from '../studio-messaging/studio-approval-reporting-line'
import { createHash } from 'node:crypto'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketService } from './studio-ticket-service'
type Dependencies = {
  organization: StudioOrganizationReader
  tickets: Pick<StudioTicketService, 'open' | 'requesterForRoutine'>
  store: StudioTicketStore
  now?: () => Date
}
type Occurrence = NonNullable<StudioTicket['fault']>['occurrences'][number]

/** The original incident, whichever member and reason were recorded with it. */
function incidentKey(entry: Occurrence): string {
  return 'dmId' in entry ? `dm:${entry.dmId}` : `room:${entry.roomId}:${entry.attentionId}`
}

/**
 * Both channel owners report incidents to the operations unit through ONE open fault ticket.
 * Later incidents are appended to it without a new message, so a backlog found at startup costs
 * the operations lead a single wake instead of one per member and reason (2026-11-08 incident).
 */
export function forwardStudioDeliveryFault(
  deps: Dependencies,
  input: {
    agentId: string
    reason: string
    sourceId: string
    location: string
    occurrence: Occurrence
  }
) {
  const reason = input.reason
  const incidents = deps.store.list().filter((ticket) => ticket.fault)
  const key = incidentKey(input.occurrence)
  if (
    incidents.some((ticket) =>
      ticket.fault?.occurrences.some((entry) => incidentKey(entry) === key)
    )
  ) {
    return
  }
  const occurrence: Occurrence = { ...input.occurrence, agentId: input.agentId, reason }
  const open = incidents.find((ticket) => ticket.status !== 'accepted')
  const at = (deps.now?.() ?? new Date()).toISOString()
  if (open?.fault) {
    const fault = open.fault
    deps.store.update(open.ticketId, (current) => ({
      ...current,
      updatedAt: at,
      fault: {
        ...fault,
        count: fault.count + 1,
        occurrences: [...fault.occurrences, occurrence]
      }
    }))
    return
  }
  const snapshot = deps.organization()
  const unit = snapshot.organizationUnits.find((entry) => entry.function === 'operations')
  if (!unit) {
    return
  }
  const projectId =
    snapshot.organizationUnits.find((entry) => entry.roomId === input.location)?.projectId ?? null
  const superior = resolveApprovalSuperiorPost({
    organization: snapshot,
    requesterId: input.agentId,
    projectId
  })
  const superiorUnit =
    superior && snapshot.roles.find((role) => role.id === superior.roleId)?.organizationUnitId
  const roomId = snapshot.organizationUnits.find((entry) => entry.id === superiorUnit)?.roomId
  const requester: StudioTicket['requester'] =
    superior && roomId ? { kind: 'agent', roomId, agentId: superior.agentId } : { kind: 'operator' }
  const ticketId = `ticket-fault-${createHash('sha256').update(`operations:${unit.id}:${incidents.length}`).digest('hex').slice(0, 32)}`
  deps.tickets.open({
    schemaVersion: 1,
    ticketId,
    kind: 'work',
    hire: null,
    staffing: null,
    parentTicketId: null,
    title: `投递故障汇总（首条：${input.agentId.slice(0, 80)} · ${reason.slice(0, 80)}）`,
    goal: `核对原投递并恢复。首条：成员 ${input.agentId}；原因 ${reason}；原群 ${input.location}；告警 ${input.sourceId}。本工单验收前出现的其他投递故障都追加到 fault.occurrences（每条带成员和原因），不另开工单、不另发通知；处理时请按该列表逐条核对。不要重放可能已执行的工作。`,
    acceptance:
      '查明原因；能自动恢复的恢复，需要改代码的修复并附测试；在部门群报告。群聊告警仅由同成员在原群的后续成功自动关闭；私信按原回执核对。',
    priority: 'high',
    department: unit.name,
    unitId: unit.id,
    projectId: unit.projectId ?? null,
    ...(unit.leadRoleId ? { assignee: { kind: 'role' as const, roleId: unit.leadRoleId } } : {}),
    requester,
    source: { kind: 'inspection', eventId: input.sourceId },
    fault: { agentId: input.agentId, reason, count: 1, occurrences: [occurrence] },
    status: 'waiting',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: at,
    updatedAt: at
  })
}
