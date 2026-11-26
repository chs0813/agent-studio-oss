import { postProposal, decideProposalException } from './studio-proposal-rule-exception'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioTicketApprovalPort } from './studio-ticket-approval-port'
import { StudioHiringDecisions } from './studio-hiring-decisions'
import { approvedTicketDecision } from './studio-ticket-approval-decision'
import { createHash } from 'node:crypto'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import {
  studioToolEntitlementAllows,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'
import { hireRequestFromSubmission, hireRouteLine } from './studio-hire-submission'
import { chiefDesk } from './studio-chief-desk'
import { PROPOSALS_PER_WEEK, ProposalSchema, type StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicketService, TicketCaller } from './studio-ticket-service'

type Agent = Extract<TicketCaller, { kind: 'agent' }>

export type StudioTicketRequestDependencies = {
  store: StudioTicketStore
  tickets: Pick<StudioTicketService, 'post'>
  rooms: Pick<RoomV2Repository, 'listMembers'> & Partial<Pick<RoomV2Repository, 'getEventById'>>
  organization: StudioOrganizationReader
  /** Create the approved staff member, seat them and bring them into the department Room. */
  hire: (
    ticket: StudioTicket
  ) => { agentId: string; displayName: string } | Promise<{ agentId: string; displayName: string }>
  now?: () => Date
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/**
 * The two requests that go to the think tank instead of a department: a business proposal, which
 * opens a discussion among all its members, and a hire request, which its moderator decides.
 */
export class StudioTicketRequests {
  approvalPort?: StudioTicketApprovalPort
  get activeHireCount(): number {
    return this.hiringDecisions.activeCount
  }
  private readonly hiringDecisions: StudioHiringDecisions
  private readonly now: () => Date

  constructor(private readonly deps: StudioTicketRequestDependencies) {
    this.now = deps.now ?? (() => new Date())
    this.hiringDecisions = new StudioHiringDecisions(deps)
  }

  submitProposal(caller: Agent, input: unknown, entitlement?: StudioToolEntitlement): StudioTicket {
    const proposal = ProposalSchema.parse(input)
    if (entitlement?.source === 'role') {
      if (
        !studioToolEntitlementAllows(entitlement, caller.agentId, 'studio_submit_proposal', null)
      ) {
        throw new Error('studio_proposal_not_business_development')
      }
    } else {
      if (entitlement && !entitlement.isCurrent()) {
        throw new Error('studio_proposal_not_business_development')
      }
      this.unitLedBy(caller, 'business_development', 'studio_proposal_not_business_development')
    }
    // Proposals go to the 总管 first; the think tank only advises when the 总管 asks it.
    const desk = chiefDesk(this.deps.organization(), this.deps.rooms)
    const since = this.now().getTime() - WEEK_MS
    const recent = this.deps.store
      .list(caller.roomId)
      .filter(
        (ticket) =>
          ticket.kind === 'proposal' &&
          ticket.requester.kind === 'agent' &&
          ticket.requester.roomId === caller.roomId &&
          Date.parse(ticket.createdAt) >= since
      )
    if (recent.length >= PROPOSALS_PER_WEEK && !proposal.ruleException) {
      throw new Error('studio_proposal_weekly_limit')
    }
    if (proposal.ruleException && !this.approvalPort) {
      throw new Error('studio_proposal_exception_approval_owner_unavailable')
    }
    const source =
      entitlement?.source === 'role' ? `${caller.roomId}:${caller.agentId}` : caller.roomId
    const proposer = entitlement?.source === 'role' ? caller.agentId : '商业开发部'
    const ticket = this.create(caller, desk, {
      kind: 'proposal',
      ...(proposal.ruleException ? { ruleException: proposal.ruleException } : {}),
      title: proposal.title,
      goal: [
        `机会：${proposal.opportunity}`,
        `依据：${proposal.evidence}`,
        `投入：${proposal.investment}`
      ].join('\n'),
      acceptance: proposal.successCriteria,
      key: `${source}:${proposal.title}:${this.now().toISOString().slice(0, 10)}`
    })
    if (proposal.ruleException) {
      this.approvalPort?.request(ticket)
    } else {
      postProposal(this.deps, ticket, proposer)
    }
    return this.deps.store.get(ticket.ticketId) ?? ticket
  }

  requestHire(caller: Agent, input: unknown): StudioTicket {
    const unit = this.unitLedBy(caller, null, 'studio_hire_not_a_department_lead')
    const request = hireRequestFromSubmission(this.deps.organization(), caller.agentId, input)
    // With the approval owner present a hire is the user's decision (it is irreversible), so it
    // stays in the requester's own Room; only the legacy path asks the think tank's moderator.
    const tank = this.approvalPort
      ? { unit, roomId: caller.roomId, leadAgentId: caller.agentId }
      : this.thinkTank()
    const ticket = this.create(caller, tank, {
      kind: 'hire',
      hire: request,
      projectId: unit.projectId ?? null,
      title: `${unit.name}招聘：${request.postName}`,
      goal: request.reason,
      acceptance: `${request.system} · ${request.roleTemplateId ?? '不指定角色'} · ${request.modelTier ?? 'standard'}`,
      key: `${caller.roomId}:${request.postName}:${this.now().toISOString()}`
    })
    this.deps.tickets.post(
      tank.roomId,
      this.approvalPort ? [] : tank.leadAgentId,
      ticket,
      'hire',
      [
        `${unit.name}经理申请招聘常驻员工：${request.postName}（${request.system}）`,
        `理由：${request.reason}`,
        hireRouteLine(request),
        this.approvalPort
          ? '[已提交用户审批，批准后自动招聘并入群]'
          : `[请判断这项工作是否会反复出现、是否值得常驻员工，临时子代理能否解决。用 studio_decide_hire 决定（ticketId: ${ticket.ticketId}，approve: true/false，note 写理由）]`
      ].join('\n')
    )
    this.approvalPort?.request(ticket)
    return this.deps.store.get(ticket.ticketId) ?? ticket
  }

  decideHire(caller: Agent, input: unknown): Promise<StudioTicket> {
    return this.approvalPort
      ? this.approvalPort.decideHire(caller, input)
      : this.hiringDecisions.decideHire(caller, input)
  }

  approvedTicketDecision(ticket: StudioTicket, event: RoomV2Event) {
    return approvedTicketDecision(this.deps.rooms, ticket, event)
  }

  decideApprovedProposal(ticketId: string, event: RoomV2Event): StudioTicket {
    return decideProposalException(this.deps, ticketId, event)
  }

  decideApprovedHire(ticketId: string, event: RoomV2Event): Promise<StudioTicket> {
    const current = this.deps.store.get(ticketId)
    if (!current) {
      throw new Error('studio_hire_decision_denied')
    }
    const authorization = this.approvedTicketDecision(current, event)
    return this.hiringDecisions.decideApproved(current, authorization.decision, authorization.actor)
  }

  canDecideHiring(ticket: StudioTicket, agentId: string): boolean {
    try {
      const tank = this.thinkTank()
      return (
        ticket.dispatch?.roomId === tank.roomId &&
        ticket.dispatch.leadAgentId === agentId &&
        tank.leadAgentId === agentId &&
        this.deps
          .organization()
          .agents.some((agent) => agent.agentId === agentId && !agent.disabled)
      )
    } catch {
      return false
    }
  }

  settleProposal(ticketId: string, conclusion: string): void {
    const ticket = this.deps.store.update(ticketId, (current) =>
      current.kind !== 'proposal' || current.status === 'accepted'
        ? current
        : {
            ...current,
            status: 'accepted',
            report: conclusion,
            updatedAt: this.now().toISOString()
          }
    )
    if (ticket.requester.kind === 'agent' && ticket.report === conclusion) {
      this.deps.tickets.post(
        ticket.requester.roomId,
        ticket.requester.agentId,
        ticket,
        'proposal-settled',
        `智囊团对提案「${ticket.title}」的结论（已经用户批准）：${conclusion}`
      )
    }
  }

  /** The unit whose Room the caller leads, optionally of one function; throws `denied` otherwise. */
  unitLedBy(
    caller: Agent,
    fn: OrganizationUnit['function'] | null,
    denied: string
  ): OrganizationUnit {
    const snapshot = this.deps.organization()
    const unit = snapshot.organizationUnits.find(
      (entry) => entry.roomId === caller.roomId && (fn === null || entry.function === fn)
    )
    const leads = snapshot.agents.some(
      (agent) =>
        agent.agentId === caller.agentId &&
        agent.assignments.some((assignment) => assignment.roleIds.includes(unit?.leadRoleId ?? ''))
    )
    if (!unit || !leads) {
      throw new Error(denied)
    }
    return unit
  }

  /** The think tank's Room, its moderator and its active members. */
  thinkTank(): {
    unit: OrganizationUnit
    roomId: string
    leadAgentId: string
    members: string[]
  } {
    const snapshot = this.deps.organization()
    const unit = snapshot.organizationUnits.find((entry) => entry.function === 'think_tank')
    const members = unit?.roomId
      ? this.deps.rooms
          .listMembers(unit.roomId)
          .filter((member) => member.status === 'active')
          .map((member) => member.agentId)
      : []
    const moderator = unit?.roomId
      ? this.deps.rooms
          .listMembers(unit.roomId)
          .find((member) => member.status === 'active' && member.role === 'moderator')
      : undefined
    if (!unit?.roomId || !moderator || members.length === 0) {
      throw new Error('studio_think_tank_unavailable')
    }
    return { unit, roomId: unit.roomId, leadAgentId: moderator.agentId, members }
  }

  /** A request ticket from the caller to the think tank, keyed so a retry opens no second one. */
  create(
    caller: Agent,
    tank: { unit: OrganizationUnit; roomId: string; leadAgentId: string },
    input: Pick<StudioTicket, 'kind' | 'title' | 'goal' | 'acceptance'> & {
      hire?: StudioTicket['hire']
      staffing?: StudioTicket['staffing']
      ruleException?: StudioTicket['ruleException']
      projectId?: string | null
      key: string
    }
  ): StudioTicket {
    const at = this.now().toISOString()
    const ticketId = `ticket-${hash(`${input.kind}:${input.key}`)}`
    return this.deps.store.create({
      schemaVersion: 1,
      ticketId,
      kind: input.kind,
      ...((input.kind === 'hire' || input.kind === 'staffing' || !!input.ruleException) &&
      this.approvalPort
        ? { approvalOwner: 'wp16' as const }
        : {}),
      ...(input.ruleException ? { ruleException: input.ruleException } : {}),
      hire: input.hire ?? null,
      staffing: input.staffing ?? null,
      parentTicketId: null,
      title: input.title,
      goal: input.goal,
      acceptance: input.acceptance,
      priority: 'normal',
      department: tank.unit.name,
      unitId: tank.unit.id,
      projectId: input.projectId ?? null,
      requester: { kind: 'agent', roomId: caller.roomId, agentId: caller.agentId },
      source: { kind: 'agent', roomId: caller.roomId, agentId: caller.agentId },
      status: 'open',
      waitingReason: null,
      returns: 0,
      dispatch: {
        roomId: tank.roomId,
        eventId: `room-ticket-${hash(`${ticketId}:${input.kind}`)}`,
        leadAgentId: tank.leadAgentId
      },
      report: null,
      reviewNote: null,
      taskContractIds: [],
      createdAt: at,
      updatedAt: at
    }).ticket
  }
}
