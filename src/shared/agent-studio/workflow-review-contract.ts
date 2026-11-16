import { WorkflowReviewRunBindingSchema } from './workflow-review-run-binding-schema'
export {
  WorkflowReviewRunBindingSchema,
  type WorkflowReviewRunBinding
} from './workflow-review-run-binding-schema'
import { z } from 'zod'
import { ArtifactRefSchema } from './collaboration-kernel-types'

const boundedId = z.string().trim().min(1).max(240)
const timestamp = z.iso.datetime({ offset: true })

export const WorkflowReviewRoleSchema = z.enum(['coordinator', 'executor', 'reviewer'])
export type WorkflowReviewRole = z.infer<typeof WorkflowReviewRoleSchema>

export const WorkflowReviewParticipantSchema = z
  .object({
    actorId: boundedId,
    systemId: boundedId,
    sessionId: boundedId,
    nativeBinding: z
      .object({
        workflowRunId: boundedId,
        nodeId: boundedId,
        taskId: boundedId,
        dispatchId: boundedId,
        turnId: boundedId
      })
      .strict()
      .optional(),
    roomBinding: z
      .object({
        agentId: boundedId,
        membershipEpoch: z.number().int().nonnegative(),
        capabilityEpoch: z.number().int().nonnegative(),
        claimId: boundedId,
        ownerRef: z.string().regex(/^native-owner:v1:[a-f0-9]{64}$/)
      })
      .strict()
      .optional()
  })
  .strict()
export type WorkflowReviewParticipant = z.infer<typeof WorkflowReviewParticipantSchema>

export const WorkflowReviewParticipantsSchema = z
  .object({
    coordinator: WorkflowReviewParticipantSchema,
    executor: WorkflowReviewParticipantSchema,
    reviewer: WorkflowReviewParticipantSchema
  })
  .strict()

export const WorkflowReviewContractStatusSchema = z.enum([
  'draft',
  'in_review',
  'rework_requested',
  'accepted',
  'delivered'
])
export type WorkflowReviewContractStatus = z.infer<typeof WorkflowReviewContractStatusSchema>

/**
 * Where the accepted artifact may be read from: which execution host accepted it, and the root
 * directory its path must live under.
 *
 * Why this is pinned alongside acceptedArtifact and not re-derived at read time: the accepting
 * agent's workspace root is mutable state, and reading the file from whatever root the agent has
 * *now* would let a later change redefine "the accepted version". Pinning the host and root at
 * acceptance makes "this file, on this host, under this root" a durable fact, and a same-bytes file
 * outside that root is refused rather than shown.
 */
export const WorkflowReviewArtifactAuthoritySchema = z
  .object({
    /** The host that accepted the artifact; only a host this machine may read is openable. */
    executionHostId: z.string().trim().min(1).max(240),
    /** Canonical root the accepted file's path must stay inside (no symlink escape). */
    approvedRoot: z.string().trim().min(1).max(4096)
  })
  .strict()
export type WorkflowReviewArtifactAuthority = z.infer<typeof WorkflowReviewArtifactAuthoritySchema>

export const WorkflowReviewContractSchema = z
  .object({
    schemaVersion: z.literal(1),
    contractId: boundedId,
    workflowRunId: boundedId,
    workflowId: boundedId,
    roomId: boundedId.optional(),
    workflowBinding: WorkflowReviewRunBindingSchema.optional(),
    participants: WorkflowReviewParticipantsSchema,
    status: WorkflowReviewContractStatusSchema,
    draftRefId: boundedId,
    initialDraftRefId: boundedId.optional(),
    acceptedDraftRefId: boundedId.optional(),
    /**
     * The accepted version's own file identity (uri + sha256), pinned when the review accepted it.
     *
     * Why this is stored and not re-derived at read time: a run's node refs are mutable, so resolving
     * "the executor node's current file" later could point at a file that was never accepted. Pinning
     * the artifact the promotion bound makes "the version shown is the version accepted" a durable
     * fact. Optional so pre-existing contracts remain valid; the reader falls back to node resolution
     * only when it is absent, and marks that fallback as not pinned.
     */
    acceptedArtifact: ArtifactRefSchema.optional(),
    /**
     * The execution host and approved root the accepted version's file must be read from.
     *
     * Why optional and pinned only on accept: pre-existing contracts remain valid (and are refused
     * at read time as un-pinned), while a fresh acceptance records where its file legitimately lives.
     */
    acceptedArtifactAuthority: WorkflowReviewArtifactAuthoritySchema.optional(),
    reviewRefId: boundedId.optional(),
    reworkRefIds: z.array(boundedId).max(2),
    deliveryRefId: boundedId.optional(),
    reworkCount: z.number().int().nonnegative().max(2),
    maxRework: z.number().int().min(0).max(2),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
  .superRefine((contract, context) => {
    if (contract.reworkCount > contract.maxRework) {
      context.addIssue({
        code: 'custom',
        path: ['reworkCount'],
        message: 'workflow_review_rework_limit_exceeded'
      })
    }
    if (contract.reworkRefIds.length !== contract.reworkCount) {
      context.addIssue({
        code: 'custom',
        path: ['reworkRefIds'],
        message: 'workflow_review_rework_refs_mismatch'
      })
    }
    if (contract.roomId) {
      for (const role of ['executor', 'reviewer'] as const) {
        const participant = contract.participants[role]
        if (
          !participant.nativeBinding &&
          (!participant.roomBinding ||
            participant.actorId !== `studio:managed-agent:${participant.roomBinding.agentId}`)
        ) {
          context.addIssue({
            code: 'custom',
            path: ['participants', role],
            message: 'workflow_review_room_binding_required'
          })
        }
      }
      if (contract.participants.executor.systemId === contract.participants.reviewer.systemId) {
        context.addIssue({
          code: 'custom',
          path: ['participants'],
          message: 'workflow_review_requires_two_providers'
        })
      }
    }
    for (const participant of Object.values(contract.participants)) {
      if (participant.roomBinding && participant.nativeBinding) {
        context.addIssue({
          code: 'custom',
          message: 'workflow_review_participant_provenance_conflict'
        })
      }
      if (
        participant.nativeBinding &&
        participant.nativeBinding.workflowRunId !== contract.workflowRunId
      ) {
        context.addIssue({
          code: 'custom',
          path: ['participants'],
          message: 'workflow_review_native_run_mismatch'
        })
      }
    }
    const actors = Object.values(contract.participants).map((participant) => participant.actorId)
    if (new Set(actors).size !== actors.length) {
      context.addIssue({
        code: 'custom',
        path: ['participants'],
        message: 'workflow_review_roles_must_be_distinct'
      })
    }
    const sessions = Object.values(contract.participants).map(
      (participant) => participant.sessionId
    )
    if (new Set(sessions).size !== sessions.length) {
      context.addIssue({
        code: 'custom',
        path: ['participants'],
        message: 'workflow_review_sessions_must_be_distinct'
      })
    }
    const systems = new Set(
      Object.values(contract.participants).map((participant) => participant.systemId)
    )
    if (systems.size < 2) {
      context.addIssue({
        code: 'custom',
        path: ['participants'],
        message: 'workflow_review_requires_two_systems'
      })
    }
    if (contract.status === 'delivered' && !contract.deliveryRefId) {
      context.addIssue({
        code: 'custom',
        path: ['deliveryRefId'],
        message: 'workflow_review_delivery_ref_required'
      })
    }
    if (
      contract.status === 'draft' &&
      contract.initialDraftRefId !== undefined &&
      contract.initialDraftRefId !== contract.draftRefId
    ) {
      context.addIssue({
        code: 'custom',
        path: ['initialDraftRefId'],
        message: 'workflow_review_initial_draft_mismatch'
      })
    }
    if (contract.acceptedDraftRefId !== undefined) {
      if (!['accepted', 'delivered'].includes(contract.status)) {
        context.addIssue({
          code: 'custom',
          path: ['acceptedDraftRefId'],
          message: 'workflow_review_accepted_draft_status_invalid'
        })
      }
      if (!contract.reviewRefId) {
        context.addIssue({
          code: 'custom',
          path: ['reviewRefId'],
          message: 'workflow_review_review_ref_required'
        })
      }
      if (contract.acceptedDraftRefId !== contract.draftRefId) {
        context.addIssue({
          code: 'custom',
          path: ['acceptedDraftRefId'],
          message: 'workflow_review_accepted_draft_mismatch'
        })
      }
    }
    // An accepted artifact identity may only exist once the contract is accepted-or-later; anything
    // earlier would let a draft carry a "pinned" file that no review ever accepted.
    if (
      contract.acceptedArtifact !== undefined &&
      !['accepted', 'delivered'].includes(contract.status)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['acceptedArtifact'],
        message: 'workflow_review_accepted_artifact_status_invalid'
      })
    }
    // A pinned authority without a pinned artifact (or outside accepted-or-later) would let a
    // contract declare where an unaccepted file may be read from.
    if (
      contract.acceptedArtifactAuthority !== undefined &&
      (contract.acceptedArtifact === undefined ||
        !['accepted', 'delivered'].includes(contract.status))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['acceptedArtifactAuthority'],
        message: 'workflow_review_accepted_artifact_authority_status_invalid'
      })
    }
  })

export type WorkflowReviewContract = z.infer<typeof WorkflowReviewContractSchema>

export const WorkflowReviewContractCreateRequestSchema = z
  .object({
    contractId: boundedId,
    workflowRunId: boundedId,
    workflowId: boundedId,
    roomId: boundedId.optional(),
    workflowBinding: WorkflowReviewRunBindingSchema.optional(),
    participants: WorkflowReviewParticipantsSchema,
    draftRefId: boundedId,
    maxRework: z.number().int().min(0).max(2).default(2),
    createdAt: timestamp
  })
  .strict()
export type WorkflowReviewContractCreateRequest = z.infer<
  typeof WorkflowReviewContractCreateRequestSchema
>

/** Renderer selectors only; main resolves the native run and current Room identities. */
export const WorkflowReviewContractIpcCreateRequestSchema = z
  .object({
    contractId: boundedId,
    workflowRunId: boundedId,
    workflowId: boundedId,
    roomId: boundedId,
    participantAgentIds: z.object({ executor: boundedId, reviewer: boundedId }).strict(),
    draftRefId: boundedId,
    maxRework: z.number().int().min(0).max(2).default(2),
    createdAt: timestamp
  })
  .strict()
export type WorkflowReviewContractIpcCreateRequest = z.infer<
  typeof WorkflowReviewContractIpcCreateRequestSchema
>

export const WorkflowReviewContractIdRequestSchema = z.object({ contractId: boundedId }).strict()

export const WorkflowReviewContractTransitionRequestSchema = z
  .object({
    contractId: boundedId,
    actorId: boundedId,
    idempotencyKey: boundedId,
    refId: boundedId.optional(),
    expectedDraftRefId: boundedId.optional(),
    transitionedAt: timestamp
  })
  .strict()
export type WorkflowReviewContractTransitionRequest = z.infer<
  typeof WorkflowReviewContractTransitionRequestSchema
>

/** Renderer transition request: actor identity is selected by the IPC channel, never supplied by the renderer. */
export const WorkflowReviewContractIpcTransitionRequestSchema = z
  .object({
    contractId: boundedId,
    idempotencyKey: boundedId,
    refId: boundedId.optional(),
    transitionedAt: timestamp
  })
  .strict()
export type WorkflowReviewContractIpcTransitionRequest = z.infer<
  typeof WorkflowReviewContractIpcTransitionRequestSchema
>
