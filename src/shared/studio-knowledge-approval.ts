import { z } from 'zod'

const text = (max: number) => z.string().min(1).max(max)
const knowledgeId = z.string().regex(/^k-[a-f0-9]{16}$/)
export const StudioKnowledgeMetadataSchema = z
  .object({
    id: knowledgeId,
    type: z.enum(['sop', 'failure', 'decision', 'method', 'artifact']),
    status: z.enum(['candidate', 'active', 'retired']),
    title: text(1000),
    scope: text(240),
    systems: z.array(text(160)).max(100),
    signature: text(2000),
    evidence: z.array(text(2000)).max(100),
    updated: z.iso.date(),
    approved_by: z.string().max(1000).nullable(),
    supersedes: knowledgeId.nullable(),
    topics: z.array(text(160)).max(100),
    review_after: z.iso.date()
  })
  .strict()

export const StudioKnowledgeSnapshotSchema = z
  .object({ metadata: StudioKnowledgeMetadataSchema, body: text(64_000) })
  .strict()

export const StudioKnowledgeApprovalSchema = z
  .object({
    knowledgeId,
    sourceRevision: z.string().regex(/^[a-f0-9]{64}$/),
    action: z.enum(['active', 'retired']),
    snapshot: StudioKnowledgeSnapshotSchema,
    proposedBody: text(64_000).optional()
  })
  .strict()
  .refine((value) => value.knowledgeId === value.snapshot.metadata.id, {
    message: 'Knowledge snapshot must identify the original knowledge',
    path: ['snapshot', 'metadata', 'id']
  })
  .refine((value) => value.action !== 'retired' || value.proposedBody === undefined, {
    message: 'Retiring knowledge does not rewrite its body',
    path: ['proposedBody']
  })

export type StudioKnowledgeApproval = z.infer<typeof StudioKnowledgeApprovalSchema>
/** Room event fields that carry a knowledge approval snapshot and its origin. */
export const StudioKnowledgeApprovalEventFields = {
  knowledgeApproval: StudioKnowledgeApprovalSchema.optional(),
  knowledgeApprovalOrigin: z.literal('operator-review').optional()
}

export const StudioKnowledgeReviewSchema = z
  .object({
    knowledge: StudioKnowledgeApprovalSchema,
    decision: z.enum(['approve', 'decline']),
    reason: z.string().trim().min(1).max(2000).optional()
  })
  .strict()

export type StudioKnowledgeReviewRequest = z.infer<typeof StudioKnowledgeReviewSchema>
export const StudioKnowledgeApprovalReadSchema = z
  .object({
    roomId: text(160),
    attentionId: text(160)
  })
  .strict()

export type StudioKnowledgeApprovalRead =
  | {
      ok: false
      reason:
        | 'not_found'
        | 'source_mismatch'
        | 'operator_decision_required'
        | 'studio_owner_unavailable'
        | 'runtime_scope_required'
    }
  | {
      ok: true
      status: 'pending' | 'approved' | 'declined' | 'expired'
      request: {
        eventId: string
        roomId: string
        createdAt: string
        expiresAt?: string
        knowledge: StudioKnowledgeApproval
      }
      decision?: {
        eventId: string
        createdAt: string
        actor: { kind: string; id: string }
        decision: 'approve' | 'decline'
      }
    }

export type StudioKnowledgeApprovalReader = (
  input: z.infer<typeof StudioKnowledgeApprovalReadSchema>
) => StudioKnowledgeApprovalRead
