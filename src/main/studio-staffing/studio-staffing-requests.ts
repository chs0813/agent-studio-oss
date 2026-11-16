import type { RoomV2Event } from '../../shared/room-v2-types'
import type { StudioTicketApprovalPort } from '../studio-tickets/studio-ticket-approval-port'
import { ticketApprovalActorLabel } from '../studio-tickets/studio-ticket-approval-decision'
import {
  emptyAgentAssignments,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import {
  studioToolEntitlementAllows,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'
import type { StudioPermissionId } from '../../shared/studio-role-permissions'
import { tierModel, type ModelTier } from '../../shared/studio-model-tiers'
import {
  HireDecisionSchema,
  StaffingProposalSchema,
  type StaffingChange,
  type StudioTicket
} from '../../shared/studio-ticket'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { StudioTicketRequests } from '../studio-tickets/studio-ticket-requests'
import type { StudioTicketService, TicketCaller } from '../studio-tickets/studio-ticket-service'

type Agent = Extract<TicketCaller, { kind: 'agent' }>

type Dependencies = {
  requests: Pick<StudioTicketRequests, 'unitLedBy' | 'thinkTank' | 'create'> &
    Partial<Pick<StudioTicketRequests, 'approvedTicketDecision'>>
  store: Pick<StudioTicketStore, 'get' | 'list' | 'update'>
  tickets: Pick<StudioTicketService, 'post'>
  agents: () => readonly ManagedAgentInstance[]
  directory: () => ManagedAgentDirectorySnapshot
  saveProfile: (write: unknown) => ManagedAgentDirectorySnapshot
  saveModelTiers: (write: unknown) => ManagedAgentDirectorySnapshot
  /** Records the tier Studio just set, for read-back and drift alerts. */
  onTierSet?: (agentId: string, tier: ModelTier) => void
  now?: () => Date
}

const TIER_NAME: Record<ModelTier, string> = { strong: '强', standard: '标准', light: '轻量' }

/**
 * The efficiency department's side of staffing: it reads how every Agent is set up and how its
 * tickets went, and proposes tier changes; the think tank's moderator approves or declines them,
 * and an approved change is written to the directory for subsequent turns.
 */
export class StudioStaffingRequests {
  approvalPort?: StudioTicketApprovalPort
  private readonly now: () => Date

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date())
  }

  overview(caller: Agent, entitlement?: StudioToolEntitlement) {
    this.authorize(caller, 'studio_staffing_overview', entitlement)
    const directory = this.deps.directory()
    const units = new Map((directory.organizationUnits ?? []).map((unit) => [unit.id, unit.name]))
    const posts = new Map(directory.roles.map((role) => [role.id, role]))
    const tickets = this.deps.store.list()
    return {
      tierTable: directory.modelTiers ?? {},
      agents: this.deps.agents().map((agent) => {
        const profile = directory.profiles.find((entry) => entry.agentId === agent.id)
        const led = tickets.filter((ticket) => ticket.dispatch?.leadAgentId === agent.id)
        const tier = profile?.modelTier ?? null
        return {
          agentId: agent.id,
          name: agent.displayName,
          system: agent.system,
          tier,
          tierModel: tier ? tierModel(directory.modelTiers, agent.system, tier) : null,
          posts: (profile?.assignments ?? []).flatMap((assignment) =>
            assignment.roleIds.flatMap((roleId) => {
              const post = posts.get(roleId)
              const unit = post?.organizationUnitId ? units.get(post.organizationUnitId) : null
              return post ? [unit ? `${unit} · ${post.name}` : post.name] : []
            })
          ),
          tickets: {
            led: led.length,
            accepted: led.filter((ticket) => ticket.status === 'accepted').length,
            escalated: led.filter((ticket) => ticket.status === 'escalated').length,
            returns: led.reduce((sum, ticket) => sum + ticket.returns, 0)
          }
        }
      })
    }
  }

  propose(caller: Agent, input: unknown, entitlement?: StudioToolEntitlement): StudioTicket {
    const proposal = StaffingProposalSchema.parse(input)
    this.authorize(caller, 'studio_propose_staffing', entitlement)
    const agents = this.deps.agents()
    for (const change of proposal.changes) {
      if (change.kind === 'agent_tier' && !agents.some((agent) => agent.id === change.agentId)) {
        throw new Error('studio_staffing_agent_not_found')
      }
    }
    const tank = this.deps.requests.thinkTank()
    const proposer =
      entitlement?.source === 'role'
        ? (agents.find((agent) => agent.id === caller.agentId)?.displayName ?? caller.agentId)
        : '效能部'
    const source =
      entitlement?.source === 'role' ? `${caller.roomId}:${caller.agentId}` : caller.roomId
    const changes = proposal.changes.map((change) => this.describe(change))
    const ticket = this.deps.requests.create(caller, tank, {
      kind: 'staffing',
      staffing: proposal,
      title: proposal.title,
      goal: proposal.reason,
      acceptance: changes.join('\n'),
      key: `${source}:${proposal.title}:${this.now().toISOString()}`
    })
    this.deps.tickets.post(
      tank.roomId,
      this.approvalPort ? [] : tank.leadAgentId,
      ticket,
      'staffing',
      [
        `${proposer}提出人员配置调整：${ticket.title}`,
        `理由：${proposal.reason}`,
        ...changes.map((line) => `- ${line}`),
        `[请判断调整是否值得：成本、质量和稳定性。用 studio_decide_staffing 决定（ticketId: ${ticket.ticketId}，approve: true/false，note 写理由）]`
      ].join('\n')
    )
    this.approvalPort?.request(ticket)
    return this.deps.store.get(ticket.ticketId) ?? ticket
  }

  private authorize(
    caller: Agent,
    permissionId: StudioPermissionId,
    entitlement?: StudioToolEntitlement
  ): void {
    if (entitlement?.source === 'role') {
      if (!studioToolEntitlementAllows(entitlement, caller.agentId, permissionId, null)) {
        throw new Error('studio_staffing_not_efficiency')
      }
    } else {
      if (entitlement && !entitlement.isCurrent()) {
        throw new Error('studio_staffing_not_efficiency')
      }
      this.deps.requests.unitLedBy(caller, 'efficiency', 'studio_staffing_not_efficiency')
    }
  }

  decide(caller: Agent, input: unknown): StudioTicket {
    if (this.approvalPort) {
      return this.approvalPort.decideStaffing(caller, input)
    }
    const decision = HireDecisionSchema.parse(input)
    const current = this.deps.store.get(decision.ticketId)
    if (current?.approvalOwner === 'wp16') {
      throw new Error('studio_ticket_approval_owner_unavailable')
    }
    if (
      current?.kind !== 'staffing' ||
      !current.staffing ||
      current.status !== 'open' ||
      current.dispatch?.roomId !== caller.roomId ||
      current.dispatch.leadAgentId !== caller.agentId
    ) {
      throw new Error('studio_staffing_decision_denied')
    }
    return this.applyDecision(current, decision)
  }

  decideApproved(ticketId: string, event: RoomV2Event): StudioTicket {
    const current = this.deps.store.get(ticketId)
    if (current?.kind !== 'staffing' || !current.staffing || current.status !== 'open') {
      throw new Error('studio_staffing_decision_denied')
    }
    const authorization = this.deps.requests.approvedTicketDecision?.(current, event)
    if (!authorization) {
      throw new Error('studio_ticket_approval_reference_invalid')
    }
    return this.applyDecision(current, authorization.decision, authorization.actor)
  }

  private applyDecision(
    current: StudioTicket,
    decision: ReturnType<typeof HireDecisionSchema.parse>,
    actor?: RoomV2Event['actor']
  ): StudioTicket {
    if (!current.staffing) {
      throw new Error('studio_staffing_decision_denied')
    }
    if (decision.approve) {
      this.apply(current.staffing.changes)
    }
    const ticket = this.deps.store.update(current.ticketId, (latest) => ({
      ...latest,
      status: 'accepted',
      report: decision.approve
        ? `已调整：${current.acceptance.replaceAll('\n', '；')}`
        : `未批准：${decision.note || '无说明'}`,
      reviewNote: decision.note || null,
      updatedAt: this.now().toISOString()
    }))
    const decider = ticketApprovalActorLabel(
      actor,
      (id) => this.deps.agents().find((agent) => agent.id === id)?.displayName
    )
    if (ticket.requester.kind === 'agent') {
      this.deps.tickets.post(
        ticket.requester.roomId,
        ticket.requester.agentId,
        ticket,
        'staffing-decided',
        decision.approve
          ? `${decider}批准了配置调整「${ticket.title}」，配置已保存；现有会话按原模型切换机制应用。${decision.note}`
          : `${decider}没有批准配置调整「${ticket.title}」：${decision.note || '无说明'}`
      )
    }
    return ticket
  }

  /** Writes the changes to the directory; returns the Agents whose sessions should move. */
  setAgentTier(agentId: string, tier: ModelTier): void {
    this.apply([{ kind: 'agent_tier', agentId, tier }])
  }

  private apply(changes: readonly StaffingChange[]): void {
    for (const change of changes) {
      const directory = this.deps.directory()
      if (change.kind === 'tier_model') {
        const table = directory.modelTiers ?? {}
        this.deps.saveModelTiers({
          expectedRevision: directory.revision,
          table: {
            ...table,
            [change.system]: { ...table[change.system], [change.tier]: change.model }
          }
        })
        continue
      }
      const profile = directory.profiles.find((entry) => entry.agentId === change.agentId)
      this.deps.saveProfile({
        agentId: change.agentId,
        expectedRevision: profile?.revision ?? 0,
        assignments: profile?.assignments ?? emptyAgentAssignments(),
        modelTier: change.tier
      })
      this.deps.onTierSet?.(change.agentId, change.tier)
    }
  }

  private describe(change: StaffingChange): string {
    if (change.kind === 'tier_model') {
      return `${change.system} 的${TIER_NAME[change.tier]}档改为 ${change.model}`
    }
    const name = this.deps.agents().find((agent) => agent.id === change.agentId)?.displayName
    return `${name ?? change.agentId} 改用${TIER_NAME[change.tier]}档`
  }
}
