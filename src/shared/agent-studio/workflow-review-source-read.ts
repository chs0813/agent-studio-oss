import type { WorkflowReviewAcceptedArtifactRead } from './workflow-review-accepted-artifact-read'

/** Read facts from the current Studio owner; this is not a C01 authorization grant. */
export type WorkflowReviewSourceRead =
  | (Extract<WorkflowReviewAcceptedArtifactRead, { ok: true }> & {
      source: { contractId: string; workflowRunId: string }
    })
  | Extract<WorkflowReviewAcceptedArtifactRead, { ok: false }>
  | { ok: false; reason: 'studio_owner_unavailable' | 'runtime_scope_required' }

export type WorkflowReviewSourceReader = (contractId: string) => WorkflowReviewSourceRead
