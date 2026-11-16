import { z } from 'zod'
import { StudioTaskWorkspacePolicySchema } from '../studio-task-workspace-policy'
import { WorkflowReviewParticipantSchema } from './workflow-review-contract'
import { WorkflowReviewRoundCoordinatorSchema } from './workflow-review-round'
import { WorkflowDefinitionSchema } from './workflow-types'
import { OrganizationTaskAdmissionSchema } from '../studio-organization-task'
import {
  TicketMemberTaskAdmissionSchema,
  TicketMemberTaskStateSchema
} from '../studio-ticket-member-task'

const id = z
  .string()
  .min(1)
  .max(240)
  .refine((value) => value === value.trim())
const timestamp = z.iso.datetime({ offset: true })
const roomBinding = WorkflowReviewParticipantSchema.shape.roomBinding.unwrap().extend({
  agentId: id,
  claimId: id
})
const coordinator = WorkflowReviewParticipantSchema.extend({
  actorId: id,
  systemId: id,
  sessionId: id,
  roomBinding
})
/** Rework rounds follow the same shape as round 0; the bound comes from the contract. */
export const WorkflowReviewIntentRoundSchema = z.number().int().min(0).max(2)
export const WorkflowReviewIntentStatusSchema = z.enum([
  'pending',
  'claimed',
  'dispatched',
  'uncertain'
])
export type WorkflowReviewIntentStatus = z.infer<typeof WorkflowReviewIntentStatusSchema>

const creation = z
  .object({
    schemaVersion: z.literal(1),
    intentId: id,
    contractId: id,
    round: WorkflowReviewIntentRoundSchema,
    workflowId: id,
    definitionVersion: z.number().int().positive(),
    executionPlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    correlationId: id,
    roomId: id,
    coordinator,
    executorAgentId: id,
    reviewerAgentId: id,
    maxRework: z.number().int().min(0).max(2),
    organizationTask: OrganizationTaskAdmissionSchema.optional(),
    ticketTask: TicketMemberTaskAdmissionSchema.optional(),
    /** New n8n tasks retain their native task contracts without a retired V2 author. */
    n8nTask: z
      .object({
        projectId: id.nullable(),
        definition: WorkflowDefinitionSchema,
        coordinatorGrantId: id.optional(),
        workspaceSelection: StudioTaskWorkspacePolicySchema.optional()
      })
      .strict()
      .optional(),
    /** Exact current draft a rework round must revise; absent for round 0. */
    expectedDraftRefId: id.optional(),
    /** The review that requested this rework; absent for round 0. */
    reworkReviewRefId: id.optional(),
    idempotencyKey: id,
    createdAt: timestamp
  })
  .strict()
function validateRoles(intent: z.infer<typeof creation>, context: z.RefinementCtx): void {
  const reworkFields = [intent.expectedDraftRefId, intent.reworkReviewRefId]
  if (
    intent.round === 0
      ? reworkFields.some((value) => value !== undefined)
      : reworkFields.some((value) => value === undefined)
  ) {
    context.addIssue({ code: 'custom', message: 'workflow_review_intent_rework_fields_invalid' })
  }
  if (intent.round > intent.maxRework) {
    context.addIssue({ code: 'custom', message: 'workflow_review_intent_round_limit_exceeded' })
  }
  const agent = intent.coordinator.roomBinding.agentId
  if (intent.coordinator.actorId !== `studio:managed-agent:${agent}`) {
    context.addIssue({ code: 'custom', message: 'workflow_review_intent_coordinator_required' })
  }
  const leadReview = intent.ticketTask?.mode === 'lead_review'
  if (
    leadReview
      ? agent !== intent.reviewerAgentId || agent === intent.executorAgentId
      : new Set([agent, intent.executorAgentId, intent.reviewerAgentId]).size !== 3
  ) {
    context.addIssue({ code: 'custom', message: 'workflow_review_intent_roles_must_be_distinct' })
  }
  if (intent.ticketTask && (intent.organizationTask || !intent.n8nTask)) {
    context.addIssue({ code: 'custom', message: 'studio_task_admission_conflict' })
  }
  if (!intent.ticketTask && intent.n8nTask?.projectId === null) {
    context.addIssue({ code: 'custom', message: 'n8n_review_project_required' })
  }
}
export const WorkflowReviewDispatchIntentCreateSchema = creation.superRefine(validateRoles)
export type WorkflowReviewDispatchIntentCreate = z.infer<
  typeof WorkflowReviewDispatchIntentCreateSchema
>

/** Evidence is persisted verbatim; the owner must authenticate every claim and replay. */
export const WorkflowReviewDispatchIntentClaimSchema = z
  .object({
    intentId: id,
    idempotencyKey: id,
    workflowRunId: id,
    claimedAt: timestamp,
    coordinator: z.union([
      WorkflowReviewRoundCoordinatorSchema,
      WorkflowReviewRoundCoordinatorSchema.omit({ grantId: true, grantVersion: true })
        .extend({ ticketId: id })
        .strict()
    ])
  })
  .strict()
export type WorkflowReviewDispatchIntentClaim = z.infer<
  typeof WorkflowReviewDispatchIntentClaimSchema
>

export const WorkflowReviewDispatchIntentSchema = creation
  .extend({
    status: WorkflowReviewIntentStatusSchema,
    workflowRunId: id.optional(),
    claimIdempotencyKey: id.optional(),
    claim: WorkflowReviewDispatchIntentClaimSchema.optional(),
    ticketState: TicketMemberTaskStateSchema.optional(),
    updatedAt: timestamp
  })
  .strict()
  .superRefine((intent, context) => {
    validateRoles(intent, context)
    if (intent.ticketState && !intent.ticketTask) {
      context.addIssue({ code: 'custom', message: 'studio_task_admission_required' })
    }
    if (intent.status === 'pending') {
      if (
        intent.workflowRunId !== undefined ||
        intent.claimIdempotencyKey !== undefined ||
        intent.claim !== undefined
      ) {
        context.addIssue({
          code: 'custom',
          message: 'workflow_review_intent_pending_claim_forbidden'
        })
      }
      return
    }
    const claim = intent.claim
    if (
      !claim ||
      intent.workflowRunId !== claim.workflowRunId ||
      intent.claimIdempotencyKey !== claim.idempotencyKey ||
      intent.intentId !== claim.intentId
    ) {
      context.addIssue({ code: 'custom', message: 'workflow_review_intent_claim_mismatch' })
      return
    }
    const source = claim.coordinator
    if (
      'ticketId' in source ? source.ticketId !== intent.ticketTask?.ticketId : !!intent.ticketTask
    ) {
      context.addIssue({ code: 'custom', message: 'studio_task_claim_admission_mismatch' })
    }
    const frozen = intent.coordinator
    if (
      source.roomId !== intent.roomId ||
      source.provider !== frozen.systemId ||
      source.sessionId !== frozen.sessionId ||
      source.agentId !== frozen.roomBinding.agentId ||
      source.claimId !== frozen.roomBinding.claimId ||
      source.ownerRef !== frozen.roomBinding.ownerRef ||
      source.membershipEpoch !== frozen.roomBinding.membershipEpoch ||
      source.capabilityEpoch !== frozen.roomBinding.capabilityEpoch
    ) {
      context.addIssue({ code: 'custom', message: 'workflow_review_intent_coordinator_mismatch' })
    }
  })
export type WorkflowReviewDispatchIntent = z.infer<typeof WorkflowReviewDispatchIntentSchema>

export const WorkflowReviewDispatchIntentTransitionSchema = z
  .object({
    intentId: id,
    workflowRunId: id,
    expected: WorkflowReviewIntentStatusSchema,
    next: WorkflowReviewIntentStatusSchema,
    updatedAt: timestamp
  })
  .strict()
