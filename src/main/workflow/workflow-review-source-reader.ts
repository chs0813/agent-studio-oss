import type { StudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import type { WorkflowReviewSourceReader } from '../../shared/agent-studio/workflow-review-source-read'
import { readWorkflowReviewAcceptedArtifact } from './workflow-review-accepted-artifact-read'

type SourceOwner = Readonly<{
  collaborationKernel: Pick<StudioOrchestrationOwner['collaborationKernel'], 'repository'>
  reviewExecutionAuthority: Pick<StudioOrchestrationOwner['reviewExecutionAuthority'], 'get'>
}>

/** Resolve the live owner per call; never create a kernel or reopen its database to read. */
export function createWorkflowReviewSourceReader(
  readOwner: () => SourceOwner | null
): WorkflowReviewSourceReader {
  return (contractId) => {
    const owner = readOwner()
    if (!owner) {
      return { ok: false, reason: 'studio_owner_unavailable' }
    }
    const repository = owner.collaborationKernel.repository
    const contract = repository.getWorkflowReviewContract(contractId)
    const artifact = readWorkflowReviewAcceptedArtifact(
      {
        repository,
        readRun: (workflowRunId) => owner.reviewExecutionAuthority.get(workflowRunId)
      },
      contractId
    )
    if (!artifact.ok) {
      return artifact
    }
    if (!contract) {
      return { ok: false, reason: 'not_delivered' }
    }
    return {
      ...artifact,
      source: { contractId: contract.contractId, workflowRunId: contract.workflowRunId }
    }
  }
}
