import { CollaborationReferenceSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  workflowReviewDeliveryView,
  type WorkflowReviewDeliveryView
} from '../../shared/agent-studio/workflow-review-delivery-view'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'

/**
 * Resolves the accepted artifact of one contract, without inventing an identity it cannot prove.
 *
 * Why the reference is read rather than derived from the contract id: the contract stores the
 * accepted draft's ref *id*, and only the reference row knows what that ref resolved to. A contract
 * whose accepted ref is not an artifact resolves to no artifact, so the viewer sees the accepted
 * version but is not told about a hash nobody recorded.
 *
 * Why this also chases the owning node's file artifact: a native three-role review stores the
 * accepted draft as the executor node's *value* ref (workflow-output:*, kind inline_json), the JSON
 * the agent produced, while the file that was actually reviewed and hashed is the *same* node's
 * artifact ref (studio_file, with uri + sha256). Reading only the value ref would hand the viewer a
 * delivered contract with no openable artifact and no hash - a delivered version nobody can point
 * at. The value ref is not itself an ArtifactRef (inline_json is absent from that enum), so it is
 * matched against the union and then followed to the node that carries it; nothing is derived from
 * the ref id or a guessed path, and only a real studio_file is ever exposed.
 */
function readAcceptedArtifact(input: {
  repository: Pick<CollaborationKernelRepository, 'getReference'>
  contract: WorkflowReviewContract
  /** The native run whose nodes carry the value/artifact refs; absent for non-native records. */
  run: WorkflowRunRecord | null
}): unknown {
  // The pinned acceptance identity is authoritative when present: it is the file the review actually
  // accepted, so a later node change cannot redefine which version is delivered. Node resolution below
  // is only the fallback for contracts promoted before this field existed.
  if (input.contract.acceptedArtifact) {
    return input.contract.acceptedArtifact
  }
  const refId = input.contract.acceptedDraftRefId ?? input.contract.draftRefId
  const stored = input.repository.getReference(refId)
  const parsed = CollaborationReferenceSchema.safeParse(stored)
  if (!parsed.success || parsed.data.refId !== refId) {
    return undefined
  }
  if (parsed.data.kind !== 'inline_json') {
    // Already an artifact reference; the projection enforces it is a real studio_file before
    // exposing it, so a provider/gateway artifact resolves to no openable file here.
    return parsed.data
  }
  return readNodeFileArtifact(input.run, input.contract.workflowRunId, parsed.data.refId)
}

function readNodeFileArtifact(
  run: WorkflowRunRecord | null,
  workflowRunId: string,
  valueRefId: string
): unknown {
  if (!run || run.workflowRunId !== workflowRunId) {
    return undefined
  }
  const owners = run.nodes.filter((node) =>
    node.valueRefs?.some((reference) => reference.refId === valueRefId)
  )
  if (owners.length !== 1) {
    return undefined
  }
  const files =
    owners[0]!.artifactRefs?.filter((reference) => reference.kind === 'studio_file') ?? []
  // Array order is not an accepted-artifact binding; ambiguity must stay unavailable.
  return files.length === 1 ? files[0] : undefined
}

/**
 * Read-only projection of one contract into its deliverable view, for the UI.
 *
 * Why this lives in main and not the renderer: the renderer must never be the thing that decides
 * which artifact a delivery bound. Main resolves the ref it durably stored and hands the renderer
 * only the identity a viewer needs, so "the version shown is the version delivered" is decided
 * where the delivery was written, not where it is displayed.
 */
export function readWorkflowReviewDeliveryView(
  deps: {
    repository: Pick<CollaborationKernelRepository, 'getReference'>
    run?: WorkflowRunRecord | null
  },
  contract: WorkflowReviewContract
): WorkflowReviewDeliveryView | null {
  return workflowReviewDeliveryView({
    contract,
    acceptedArtifact: readAcceptedArtifact({
      repository: deps.repository,
      contract,
      run: deps.run ?? null
    })
  })
}
