import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import {
  studioToolEntitlementAllows,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'
import { studioToolProject } from '../studio-messaging/studio-tool-project'
import { postTierTool, setPostTier } from '../studio-staffing/studio-post-tier'
import { organizationAdminTools } from '../studio-tickets/studio-organization-admin'
import {
  memberWorkspaceTool,
  runMemberWorkspaceTool
} from '../studio-workspaces/studio-member-workspace'
import { z } from 'zod'
import {
  HireDecisionSchema,
  HireSubmissionSchema,
  ProposalSchema,
  StaffingProposalSchema,
  TicketDeliverSchema,
  TicketReviewSchema
} from '../../shared/studio-ticket'
import { ChiefAssignmentSchema } from '../../shared/studio-chief'
import { assignAsChief } from '../studio-tickets/studio-chief-assign'
import type { StudioTicketService, TicketCaller } from '../studio-tickets/studio-ticket-service'
import {
  studioWorkflowRunner,
  WorkflowRunRequestSchema
} from '../studio-workflows/studio-workflow-runner'

const listSchema = z.object({}).strict()

export const roomTicketTools = [
  ...organizationAdminTools,
  postTierTool,
  memberWorkspaceTool,
  {
    name: STUDIO_TOOL_NAMES.listTickets,
    description:
      'List the tickets this Room handles as a department or asked for as a requester, with status, report and linked member tasks.',
    inputSchema: z.toJSONSchema(listSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.deliverTicket,
    description:
      'As the department lead, deliver a ticket after checking the work against its acceptance criteria. The report says what was done, where the output is, and what is left.',
    inputSchema: z.toJSONSchema(TicketDeliverSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.reviewTicket,
    description:
      'As the requester, accept a delivered ticket or return it with a note saying what does not meet the acceptance criteria.',
    inputSchema: z.toJSONSchema(TicketReviewSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.assignTicket,
    description:
      'Assign a ticket by department name. The chief may assign any department; a department lead may assign only posts in their unit and subordinate units. Other posts require an explicit dispatch grant. Set assignee to {kind:"role", roleId:"..."} to select an execution post; otherwise the department lead receives it. Big or unclear matters go to the think tank. Results return here for review.',
    inputSchema: z.toJSONSchema(ChiefAssignmentSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.submitProposal,
    description:
      'Send a business opportunity to the think tank for evaluation when authorized: what it is, the evidence and sources, the investment, and what counts as a successful validation. By default at most three per originating Room a week. For an exception, supply ruleException={reason,userSpecified}; only the user can approve it, never the chief.',
    inputSchema: z.toJSONSchema(ProposalSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.requestHire,
    description:
      'As a department lead, ask for a permanent staff member when the same work keeps coming. State the post, responsibilities, system, tier, permissions, expected usage, spend and reason; a request missing any is refused. To fill a vacant post (in any department), set vacantPostId to it and postName to its name: the Agent then joins the department of that post; a new post is only added when no vacant one has that name. The 总管 approves it unless it uses a new system, needs permissions beyond the department, adds spend, or is the 总管 own request, which go to the user. Default system rules: leads use Claude; executors use another system. For special cases or a user-specified system, include ruleException: {reason, userSpecified} to request an exception from the user; the chief cannot approve it. For one-off help, use temporary helpers in your own session instead.',
    inputSchema: z.toJSONSchema(HireSubmissionSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.decideHire,
    description:
      'As the think tank moderator, approve or decline a hire request. Approving creates the Agent, seats it in the department and adds it to the department Room.',
    inputSchema: z.toJSONSchema(HireDecisionSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.staffingOverview,
    description:
      'When authorized for global staffing, read every Agent: system, model tier and the model it names, posts, and how the tickets it led went (accepted, escalated, returns), plus the tier table.',
    inputSchema: z.toJSONSchema(listSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.proposeStaffing,
    description:
      'When authorized for global staffing, propose changes to the think tank: put an Agent on another tier (agent_tier), or point a system tier at another of its models (tier_model, moves every Agent on it). Say why.',
    inputSchema: z.toJSONSchema(StaffingProposalSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.decideStaffing,
    description:
      'As the think tank moderator, approve or decline a staffing proposal. Approving writes the changes and moves the affected Agents to the new model.',
    inputSchema: z.toJSONSchema(HireDecisionSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.listWorkflows,
    description:
      'List the n8n workflow automations available in this context: name, whether it is on, its schedule and its last run.',
    inputSchema: z.toJSONSchema(listSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.runWorkflow,
    description:
      'Run an n8n workflow automation now when the work in hand needs it. It runs exactly as when the operator presses Run, including any approval steps inside the workflow.',
    inputSchema: z.toJSONSchema(WorkflowRunRequestSchema)
  }
]

/** Runs a ticket tool for the calling member, or returns null when the tool is not one. */
export async function executeRoomTicketTool(
  tool: string,
  args: unknown,
  caller: Extract<TicketCaller, { kind: 'agent' }>,
  tickets: StudioTicketService,
  entitlement?: StudioToolEntitlement
): Promise<{ success: boolean; text: string } | null> {
  if (tool === postTierTool.name) {
    const admin = tickets.organizationAdmin
    if (!admin || !tickets.staffing) {
      throw new Error('studio_post_tier_unavailable')
    }
    return {
      success: true,
      text: JSON.stringify(
        setPostTier(
          {
            authorize: (id) =>
              admin.authorize(
                id,
                entitlement,
                tool,
                entitlement
                  ? studioToolProject({
                      tool,
                      arguments: args,
                      defaultProjectId: null,
                      organization: tickets.organization(),
                      tickets: []
                    })
                  : undefined
              ),
            directory: () => admin.directory(),
            organization: tickets.organization,
            staffing: tickets.staffing
          },
          caller.agentId,
          args
        )
      )
    }
  }
  if (tool === memberWorkspaceTool.name) {
    const result = await runMemberWorkspaceTool(tickets, caller.agentId, args, entitlement)
    return { success: true, text: JSON.stringify(result) }
  }
  if (organizationAdminTools.some((entry) => entry.name === tool)) {
    if (!tickets.organizationAdmin) {
      throw new Error('studio_organization_admin_unavailable')
    }
    try {
      return {
        success: true,
        text: JSON.stringify(
          await tickets.organizationAdmin.execute(tool, args, caller.agentId, entitlement)
        )
      }
    } catch (error) {
      // Only this host-generated, numeric conflict is safe to return through every provider bridge.
      if (
        tool === 'studio_update_post' &&
        error instanceof Error &&
        /^studio_organization_revision_conflict: expected \d+, current \d+; read studio_get_organization again before replacing responsibilities$/.test(
          error.message
        )
      ) {
        return { success: false, text: error.message }
      }
      throw error
    }
  }
  if (tool === 'studio_list_tickets') {
    listSchema.parse(args)
    return { success: true, text: JSON.stringify(tickets.list(caller.roomId)) }
  }
  if (tool === 'studio_deliver_ticket') {
    return { success: true, text: JSON.stringify(tickets.deliver(caller, args)) }
  }
  if (tool === 'studio_review_ticket') {
    return { success: true, text: JSON.stringify(tickets.review(caller, args)) }
  }
  const requests = tickets.requests
  if (requests && tool === 'studio_assign_ticket') {
    const assigned = assignAsChief(
      { organization: tickets.organization, tickets, requests },
      caller,
      args,
      entitlement
    )
    return { success: true, text: JSON.stringify(assigned) }
  }
  if (requests && tool === 'studio_submit_proposal') {
    return {
      success: true,
      text: JSON.stringify(requests.submitProposal(caller, args, entitlement))
    }
  }
  if (requests && tool === 'studio_request_hire') {
    return { success: true, text: JSON.stringify(requests.requestHire(caller, args)) }
  }
  if (requests && tool === 'studio_decide_hire') {
    return { success: true, text: JSON.stringify(await requests.decideHire(caller, args)) }
  }
  if (tool === 'studio_list_workflows' || tool === 'studio_run_workflow') {
    const roleGrant = entitlement?.source === 'role'
    if (!roleGrant) {
      if (!requests) {
        throw new Error('studio_workflow_not_a_lead')
      }
      requests.unitLedBy(caller, null, 'studio_workflow_not_a_lead')
    }
    if (entitlement && !entitlement.isCurrent()) {
      throw new Error('studio_workflow_permission_denied')
    }
    const runner = studioWorkflowRunner()
    if (!runner) {
      throw new Error('studio_workflows_unavailable')
    }
    if (tool === 'studio_list_workflows') {
      listSchema.parse(args)
      if (
        roleGrant &&
        !studioToolEntitlementAllows(
          entitlement,
          caller.agentId,
          tool,
          entitlement?.projectId ?? null
        )
      ) {
        throw new Error('studio_workflow_permission_denied')
      }
      const entries = runner.list()
      const visible =
        roleGrant && entitlement?.projectId
          ? entries.filter(
              (entry) => runner.projectFor?.(entry.automationId) === entitlement.projectId
            )
          : entries
      return { success: true, text: JSON.stringify(visible) }
    }
    const request = WorkflowRunRequestSchema.parse(args)
    if (
      roleGrant &&
      !studioToolEntitlementAllows(
        entitlement,
        caller.agentId,
        tool,
        runner.projectFor?.(request.automationId) ?? null
      )
    ) {
      throw new Error('studio_workflow_permission_denied')
    }
    return { success: true, text: JSON.stringify(await runner.run(request.automationId)) }
  }
  const staffing = tickets.staffing
  if (staffing && tool === 'studio_staffing_overview') {
    listSchema.parse(args)
    return { success: true, text: JSON.stringify(staffing.overview(caller, entitlement)) }
  }
  if (staffing && tool === 'studio_propose_staffing') {
    return { success: true, text: JSON.stringify(staffing.propose(caller, args, entitlement)) }
  }
  if (staffing && tool === 'studio_decide_staffing') {
    return { success: true, text: JSON.stringify(staffing.decide(caller, args)) }
  }
  return null
}

/**
 * `studio_create_review_task` takes an optional `ticketId`, so the lead's member tasks are
 * recorded on the ticket they serve. The task tool itself never sees it.
 */
export function splitTicketId(args: unknown): { ticketId: string | null; rest: unknown } {
  if (!args || typeof args !== 'object' || !('ticketId' in args)) {
    return { ticketId: null, rest: args }
  }
  const { ticketId, ...rest } = args
  return { ticketId: typeof ticketId === 'string' && ticketId ? ticketId : null, rest }
}

export function linkedContractId(text: string): string | null {
  try {
    const parsed = z.object({ contractId: z.string() }).safeParse(JSON.parse(text))
    return parsed.success ? parsed.data.contractId : null
  } catch {
    return null
  }
}
