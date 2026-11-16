import { HireRuleExceptionSchema } from './studio-hire-request'
import { StudioExternalWritebackAttemptSchema } from './studio-external-task-writeback'
import { StudioExternalTaskSourceSchema } from './studio-external-task-ticket'
import { z } from 'zod'
import { ModelTierSchema } from './studio-model-tiers'
import { RoutineRunSchema } from './studio-routine'
import {
  StudioTicketAssigneeSchema,
  StudioTicketArtifactsSchema,
  StudioTicketProjectRefSchema,
  StudioTicketExecutionWorkspaceSchema
} from './studio-ticket-work-fields'
import { StudioTicketWorkflowExecutionSchema } from './agent-studio/studio-workflow-execution'
import { StudioTicketFeedbackRoutesSchema } from './studio-ticket-feedback'
import { HireRequestSchema } from './studio-hire-request'
import { StudioTicketKnowledgeSchema } from './studio-ticket-knowledge'

export const StudioTicketExecutionSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('direct') }).strict(),
  StudioTicketWorkflowExecutionSchema
])

const id = z.string().trim().min(1).max(240)
const text = (max: number) => z.string().trim().min(1).max(max)
const timestamp = z.string().datetime()

/** How many times a requester may send a delivery back before it needs the operator. */
export const TICKET_MAX_RETURNS = 2

/** The department system inspection tickets go to; the unit with the operations function answers it. */
export const STUDIO_OPERATIONS_DEPARTMENT = '工程开发部'

export const TicketPrioritySchema = z.enum(['high', 'normal', 'low'])
export type TicketPriority = z.infer<typeof TicketPrioritySchema>

/**
 * waiting: the department, its Room or its lead does not exist yet.
 * open: the department's lead has the ticket. delivered: the lead reported back and the
 * requester has not decided. accepted: done. escalated: returned too often; the operator decides.
 */
export const TicketStatusSchema = z.enum(['waiting', 'open', 'delivered', 'accepted', 'escalated'])
export type TicketStatus = z.infer<typeof TicketStatusSchema>

/** Who confirms the delivery: a member in a Room (such as a think tank's moderator) or you. */
export const TicketRequesterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('operator') }).strict(),
  z.object({ kind: z.literal('agent'), roomId: id, agentId: id }).strict()
])
export type TicketRequester = z.infer<typeof TicketRequesterSchema>

export const TicketSourceSchema = z.discriminatedUnion('kind', [
  StudioExternalTaskSourceSchema,
  z.object({ kind: z.literal('user') }).strict(),
  z.object({ kind: z.literal('chief'), agentId: id, roomId: id, eventId: id.optional() }).strict(),
  z.object({ kind: z.literal('external_agent'), externalAgentId: id, requestId: id }).strict(),
  z
    .object({
      kind: z.literal('automation'),
      automationId: id,
      scheduledFor: z.number().int().nonnegative()
    })
    .strict(),
  z.object({ kind: z.literal('inspection'), eventId: id }).strict(),
  z.object({ kind: z.literal('memo'), roomId: id, eventId: id, item: z.number().int() }).strict(),
  z.object({ kind: z.literal('agent'), roomId: id, agentId: id }).strict(),
  z.object({ kind: z.literal('routine'), unitId: id, routineId: id }).strict(),
  z
    .object({ kind: z.literal('workflow'), workflowId: id, version: z.number().int().positive() })
    .strict()
])
export type TicketSource = z.infer<typeof TicketSourceSchema>

/**
 * A staffing change the efficiency department proposes and the think tank approves: put one Agent
 * on another model tier, or point a system's tier at another of its models (moves everyone on it).
 */
export const StaffingChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent_tier'), agentId: id, tier: ModelTierSchema }).strict(),
  z
    .object({
      kind: z.literal('tier_model'),
      system: text(40),
      tier: ModelTierSchema,
      model: text(200)
    })
    .strict()
])
export type StaffingChange = z.infer<typeof StaffingChangeSchema>

export const StaffingProposalSchema = z
  .object({
    title: text(200),
    reason: text(4000),
    changes: z.array(StaffingChangeSchema).min(1).max(20)
  })
  .strict()
export type StaffingProposal = z.infer<typeof StaffingProposalSchema>

/** At most this many business proposals per business development department in seven days. */
export const PROPOSALS_PER_WEEK = 3

export { HireRequestSchema, HireSubmissionSchema, type HireRequest } from './studio-hire-request'

export const ProposalSchema = z
  .object({
    title: text(200),
    opportunity: text(4000),
    evidence: text(4000),
    investment: text(2000),
    successCriteria: text(2000),
    ruleException: HireRuleExceptionSchema.optional()
  })
  .strict()

export const StudioTicketWorkspaceSchema = z
  .object({
    hostId: id,
    workspaceId: id,
    workspacePath: text(32768),
    execution: StudioTicketExecutionWorkspaceSchema.optional()
  })
  .strict()
export type StudioTicketWorkspace = z.infer<typeof StudioTicketWorkspaceSchema>

/**
 * A request from one part of the organization to a department: what to achieve and how the
 * requester will judge it. The department's lead decides who does the work; the requester
 * accepts or returns the delivery. Tickets name departments, never Agents.
 */
export const StudioTicketSchema = z
  .object({
    schemaVersion: z.literal(1),
    ticketId: id,
    /** work: a department's job. proposal: an opportunity for the think tank. hire: staff.
     *  staffing: model and tier changes for the think tank to approve. */
    kind: z.enum(['work', 'proposal', 'hire', 'staffing', 'routine']).default('work'),
    /** Hiring/staffing was created under WP16 before any decision could execute. */
    approvalOwner: z.literal('wp16').optional(),
    /** Operations incidents are counted on the original work ticket, not in a second registry. */
    fault: z
      .object({
        agentId: id,
        reason: text(240),
        count: z.number().int().positive(),
        occurrences: z
          .array(
            z.union([
              z
                .object({
                  roomId: id,
                  attentionId: id,
                  agentId: id.optional(),
                  reason: text(240).optional()
                })
                .strict(),
              z.object({ dmId: id, agentId: id.optional(), reason: text(240).optional() }).strict()
            ])
          )
          .min(1)
      })
      .strict()
      .optional(),
    /** Original user-only request to exceed the proposal weekly limit. */
    ruleException: HireRuleExceptionSchema.optional(),
    /** routine: the scheduled run that opened it and how its delivery is reviewed. */
    routine: RoutineRunSchema.optional(),
    hire: HireRequestSchema.nullable().default(null),
    /** staffing: the efficiency department's proposed changes. */
    staffing: StaffingProposalSchema.nullable().default(null),
    parentTicketId: id.nullable(),
    title: text(200),
    goal: text(4000),
    acceptance: text(4000),
    priority: TicketPrioritySchema,
    department: text(80),
    unitId: id.nullable(),
    /** Requested post; dispatch freezes its actual eligible holder in leadAgentId. */
    assignee: StudioTicketAssigneeSchema.optional(),
    projectId: id.nullable(),
    projectRef: StudioTicketProjectRefSchema.optional(),
    requester: TicketRequesterSchema,
    source: TicketSourceSchema,
    externalWritebacks: z.array(StudioExternalWritebackAttemptSchema).max(100).optional(),
    status: TicketStatusSchema,
    /** Why a waiting ticket could not reach its department. */
    waitingReason: z
      .enum([
        'department_missing',
        'room_missing',
        'lead_missing',
        'post_vacant',
        'workspace_preparing',
        'workspace_unavailable'
      ])
      .nullable(),
    returns: z.number().int().min(0),
    /** Where the lead received it: the department Room and the message there. */
    dispatch: z.object({ roomId: id, eventId: id, leadAgentId: id }).strict().nullable(),
    report: z.string().max(20000).nullable(),
    reviewNote: z.string().max(4000).nullable(),
    /** Execution/review tasks the lead created for members while working on this ticket. */
    taskContractIds: z.array(id).max(100),
    execution: StudioTicketExecutionSchema.optional(),
    artifacts: StudioTicketArtifactsSchema.optional(),
    /** Where the accepted delivery landed in the shared knowledge layer (Evolve). */
    knowledge: StudioTicketKnowledgeSchema.optional(),
    feedbackRoutes: StudioTicketFeedbackRoutesSchema.optional(),
    /** Per-host collaboration directories in the original workspace catalog. */
    workspaces: z.array(StudioTicketWorkspaceSchema).max(100).optional(),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
export type StudioTicket = z.infer<typeof StudioTicketSchema>

export const TicketDeliverSchema = z
  .object({ ticketId: id, report: text(20000), artifacts: StudioTicketArtifactsSchema.optional() })
  .strict()
export const TicketReviewSchema = z
  .object({
    ticketId: id,
    verdict: z.enum(['accept', 'return']),
    note: z.string().trim().max(4000).default('')
  })
  .strict()
export const HireDecisionSchema = z
  .object({
    ticketId: id,
    approve: z.boolean(),
    note: z.string().trim().max(2000).default('')
  })
  .strict()
export const TicketListSchema = z.object({ roomId: id.optional() }).strict()
