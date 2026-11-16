import { createHash } from 'node:crypto'
import { ChiefAssignmentSchema } from '../../shared/studio-chief'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketRequests } from './studio-ticket-requests'
import type { StudioTicketService, TicketCaller } from './studio-ticket-service'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import {
  studioJurisdiction,
  requirePostInJurisdiction,
  requireUnitInJurisdiction
} from './studio-organization-jurisdiction'
import {
  studioToolEntitlementAllows,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'

type Dependencies = {
  organization: StudioOrganizationReader
  tickets: Pick<StudioTicketService, 'open' | 'post'>
  requests: Pick<StudioTicketRequests, 'thinkTank' | 'create'>
  now?: () => Date
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/**
 * The 总管 hands work out from whichever Room it is in: to a department as a work ticket its lead
 * receives, or to the think tank as a topic all its members discuss. Either way the result comes
 * back to the requester in that Room. Department managers dispatch within their jurisdiction;
 * configured dispatcher grants retain their existing resource-scoped entitlement.
 */
export function assignAsChief(
  deps: Dependencies,
  caller: Extract<TicketCaller, { kind: 'agent' }>,
  input: unknown,
  entitlement?: StudioToolEntitlement
): StudioTicket {
  const request = ChiefAssignmentSchema.parse(input)
  const snapshot = deps.organization()
  const jurisdiction = studioJurisdiction(snapshot, caller.agentId)
  const chief = jurisdiction.chief
  const manager = !chief && jurisdiction.unitIds.size > 0
  const unit = snapshot.organizationUnits.find(
    (entry) => entry.kind !== 'group' && entry.name.trim() === request.department
  )
  const permitted =
    entitlement?.source === 'role'
      ? studioToolEntitlementAllows(
          entitlement,
          caller.agentId,
          STUDIO_TOOL_NAMES.assignTicket,
          unit?.projectId ?? null
        )
      : chief || manager
  if (!permitted || (entitlement && !entitlement.isCurrent())) {
    throw new Error('studio_assign_not_chief')
  }
  if (!unit) {
    throw new Error(
      `studio_department_not_found: ${snapshot.organizationUnits
        .filter((entry) => entry.kind !== 'group')
        .map((entry) => entry.name)
        .join(', ')}`
    )
  }
  if (manager) {
    requireUnitInJurisdiction(jurisdiction, unit.id)
    const post = request.assignee?.roleId ?? unit.leadRoleId
    if (post) {
      requirePostInJurisdiction(snapshot, jurisdiction, post)
    }
  }
  if (
    request.assignee &&
    !snapshot.roles.some(
      (role) => role.id === request.assignee?.roleId && role.organizationUnitId === unit.id
    )
  ) {
    throw new Error('studio_ticket_assignee_unit_mismatch')
  }
  const now = (deps.now ?? (() => new Date()))()
  const day = now.toISOString().slice(0, 10)
  // shortcut: keep legacy chief keys until WP17 supplies stable source-task creation IDs.
  const source = chief ? 'chief' : `dispatcher:${caller.agentId}`
  const issuer = chief
    ? '总管'
    : (snapshot.agents.find((agent) => agent.agentId === caller.agentId)?.displayName ??
      caller.agentId)
  if (unit.function === 'think_tank') {
    const tank = deps.requests.thinkTank()
    const ticket = deps.requests.create(caller, tank, {
      kind: 'proposal',
      title: request.title,
      goal: request.goal,
      acceptance: request.acceptance,
      key: `${source}:${caller.roomId}:${request.title}:${day}`
    })
    deps.tickets.post(
      tank.roomId,
      tank.members,
      ticket,
      'proposal',
      [
        `${issuer}交来议题：${ticket.title}`,
        ticket.goal,
        `期望的结果：${ticket.acceptance}`,
        '[请讨论方向和方案，写决策纪要：纪要里交给各部门的事项会作为工单派出；需要花钱、对外公开或不可逆的事项交给用户批准]'
      ].join('\n'),
      'proposal'
    )
    return ticket
  }
  const at = now.toISOString()
  const target = request.assignee ? `${unit.id}:post:${request.assignee.roleId}` : unit.id
  return deps.tickets.open({
    schemaVersion: 1,
    ticketId: `ticket-${hash(`${source}:${caller.roomId}:${target}:${request.title}:${day}`)}`,
    kind: 'work',
    hire: null,
    staffing: null,
    parentTicketId: null,
    title: request.title,
    goal: request.goal,
    acceptance: request.acceptance,
    priority: request.priority,
    department: unit.name,
    unitId: null,
    ...(request.assignee ? { assignee: request.assignee } : {}),
    projectId: null,
    requester: { kind: 'agent', roomId: caller.roomId, agentId: caller.agentId },
    source: { kind: chief ? 'chief' : 'agent', roomId: caller.roomId, agentId: caller.agentId },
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
}
