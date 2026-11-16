import { z } from 'zod'
import type { TicketSource } from '../studio-ticket'
import {
  StudioTicketAssigneeSchema,
  StudioTicketProjectRefSchema
} from '../studio-ticket-work-fields'
import { StudioTicketFeedbackRoutesSchema } from '../studio-ticket-feedback'
import { JsonValueSchema, WorkflowV2RunRequestSchema } from './workflow-v2-types'

const id = z.string().trim().min(1).max(240)
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const StudioWorkflowAgentTargetSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('fixed_agent'), agentId: id }).strict(),
  z.object({ mode: z.literal('role'), roleId: id }).strict(),
  z.object({ mode: z.literal('department'), unitId: id }).strict()
])
export type StudioWorkflowAgentTarget = z.infer<typeof StudioWorkflowAgentTargetSchema>

export const StudioWorkflowResolvedTargetSchema = z
  .object({
    nodeId: id,
    agentId: id,
    workspaceId: id,
    hostId: id,
    provider: id,
    approvedRoot: z.string().min(1).max(32768)
  })
  .strict()
export type StudioWorkflowResolvedTarget = z.infer<typeof StudioWorkflowResolvedTargetSchema>

/** Work configuration only. The native owner remains the sole execution-status authority. */
export const StudioTicketWorkflowExecutionSchema = z
  .object({
    mode: z.literal('workflow'),
    workflowId: id,
    definitionVersion: z.number().int().positive(),
    workflowRunId: id.optional(),
    correlationId: id.optional(),
    sourcePlanHash: hash.optional(),
    executionPlanHash: hash.optional(),
    directoryRevision: z.number().int().nonnegative().optional(),
    input: JsonValueSchema.optional(),
    targets: z.array(StudioWorkflowResolvedTargetSchema).max(100).optional()
  })
  .strict()
export type StudioTicketWorkflowExecution = z.infer<typeof StudioTicketWorkflowExecutionSchema>

export const StudioWorkflowCreateTicketSchema = z
  .object({
    workflowId: id,
    version: z.number().int().positive(),
    requestId: id,
    unitId: id,
    title: z.string().trim().min(1).max(200),
    goal: z.string().trim().min(1).max(4000),
    acceptance: z.string().trim().min(1).max(4000),
    projectId: id.nullable().optional(),
    projectRef: StudioTicketProjectRefSchema.optional(),
    assignee: StudioTicketAssigneeSchema.optional(),
    feedbackRoutes: StudioTicketFeedbackRoutesSchema.optional(),
    input: JsonValueSchema.optional()
  })
  .strict()
export type StudioWorkflowCreateTicket = z.infer<typeof StudioWorkflowCreateTicketSchema>
/** Supplied by the original host caller; renderer input cannot claim origin. */
export type StudioWorkflowTicketOrigin = Extract<TicketSource, { kind: 'user' | 'automation' }>
export const StudioWorkflowTicketRefSchema = z.object({ ticketId: id }).strict()
export type StudioWorkflowTicketRef = z.infer<typeof StudioWorkflowTicketRefSchema>
export const StudioWorkflowRunRequestSchema = WorkflowV2RunRequestSchema.omit({
  executionAuthority: true
}).extend({
  ticketId: id,
  expectedTicketUpdatedAt: z.iso.datetime({ offset: true })
})
export type StudioWorkflowRunRequest = z.infer<typeof StudioWorkflowRunRequestSchema>
export const StudioWorkflowStartRequestSchema = StudioWorkflowRunRequestSchema.extend({
  previewHash: hash
})
export type StudioWorkflowStartRequest = z.infer<typeof StudioWorkflowStartRequestSchema>
export type StudioWorkflowPreview = {
  ready: boolean
  reasons: string[]
  previewHash: string | null
  directoryRevision: number
  targets: StudioWorkflowResolvedTarget[]
}
