import { z } from 'zod'
import { ArtifactRefSchema } from './collaboration-kernel-types'
import { WorkflowReviewContractSchema } from './workflow-review-contract'

/**
 * The accepted-artifact view of one workflow review contract, as read by the UI.
 *
 * Why this is a projection and not the contract itself: a renderer must never re-derive which
 * artifact a delivery bound from mutable state it happens to hold, and it must not be handed the
 * participants' session/owner identity it has no use for. The projection carries exactly the
 * identity a viewer needs to prove it is looking at the *accepted* version — the contract id, the
 * delivery ref the write bound, the accepted draft ref, and the artifact's own sha256 when the
 * reference declares one — and nothing that would let a renderer self-assert identity.
 */
export const WorkflowReviewDeliveryViewSchema = z
  .object({
    schemaVersion: z.literal(1),
    contractId: z.string().trim().min(1).max(240),
    workflowRunId: z.string().trim().min(1).max(240),
    roomId: z.string().trim().min(1).max(240).optional(),
    status: WorkflowReviewContractSchema.shape.status,
    /** Present only once the contract reached `accepted`; the version a delivery must equal. */
    acceptedDraftRefId: z.string().trim().min(1).max(240).optional(),
    /** Present only once the coordinator's delivery write landed. */
    deliveryRefId: z.string().trim().min(1).max(240).optional(),
    /** The accepted draft's own artifact identity when it resolves to one; never invented. */
    acceptedArtifact: ArtifactRefSchema.optional(),
    updatedAt: WorkflowReviewContractSchema.shape.updatedAt
  })
  .strict()
  .superRefine((view, context) => {
    // Why: a delivered contract without its delivery ref, or an accepted ref without the status
    // that authorises it, would let a viewer believe a version was accepted/delivered when the
    // durable row does not say so.
    if (view.status === 'delivered' && !view.deliveryRefId) {
      context.addIssue({
        code: 'custom',
        path: ['deliveryRefId'],
        message: 'workflow_review_delivery_view_ref_required'
      })
    }
    if (view.acceptedDraftRefId !== undefined && !['accepted', 'delivered'].includes(view.status)) {
      context.addIssue({
        code: 'custom',
        path: ['acceptedDraftRefId'],
        message: 'workflow_review_delivery_view_accepted_status_invalid'
      })
    }
  })
export type WorkflowReviewDeliveryView = z.infer<typeof WorkflowReviewDeliveryViewSchema>

/**
 * Project one contract row into the read view.
 *
 * Why it takes the resolved artifact separately: the durable contract stores ref *ids*, and the
 * artifact hash lives on the referenced artifact row. Passing it in keeps this a pure function and
 * stops the projection from inventing a hash the contract never had.
 */
export function workflowReviewDeliveryView(input: {
  contract: z.infer<typeof WorkflowReviewContractSchema>
  acceptedArtifact?: unknown
}): WorkflowReviewDeliveryView | null {
  const contract = input.contract
  if (contract.status !== 'accepted' && contract.status !== 'delivered') {
    return null
  }
  const parsedArtifact = ArtifactRefSchema.safeParse(input.acceptedArtifact)
  return WorkflowReviewDeliveryViewSchema.parse({
    schemaVersion: 1,
    contractId: contract.contractId,
    workflowRunId: contract.workflowRunId,
    ...(contract.roomId ? { roomId: contract.roomId } : {}),
    status: contract.status,
    ...(contract.acceptedDraftRefId ? { acceptedDraftRefId: contract.acceptedDraftRefId } : {}),
    ...(contract.deliveryRefId ? { deliveryRefId: contract.deliveryRefId } : {}),
    ...(parsedArtifact.success && parsedArtifact.data.kind === 'studio_file'
      ? { acceptedArtifact: parsedArtifact.data }
      : {}),
    updatedAt: contract.updatedAt
  })
}
