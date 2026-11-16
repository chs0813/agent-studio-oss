import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { fileURLToPath } from 'node:url'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'
import type { WorkflowReviewArtifactAuthority } from '../../shared/agent-studio/workflow-review-contract'
import { WorkflowReviewRunBindingSchema } from '../../shared/agent-studio/workflow-review-contract'
import type { readWorkflowReviewVerdictEvidence } from './workflow-review-verdict-evidence'

/** Host-derived identities only; workflow producers never acquire fabricated Room claims. */

/**
 * The accepted version's file identity, resolved from the draft value ref's owning node.
 *
 * Why this is pinned at promotion and not re-derived when the view is read later: run node refs are
 * mutable, so a later read could resolve a file the review never accepted. The node that owns the
 * accepted draft value ref names the reviewed file; requiring exactly one such node and exactly one
 * studio_file keeps an ambiguous or replaced ref from being recorded as the accepted version at all.
 */
function acceptedFileArtifact(
  run: {
    nodes: readonly {
      valueRefs?: readonly { refId: string }[]
      artifactRefs?: readonly ArtifactRef[]
    }[]
  },
  draftRefId: string,
  decision: string
): ArtifactRef | undefined {
  if (decision !== 'accept') {
    return undefined
  }
  const owners = run.nodes.filter((node) =>
    node.valueRefs?.some((reference) => reference.refId === draftRefId)
  )
  if (owners.length !== 1) {
    return undefined
  }
  const files =
    owners[0]!.artifactRefs?.filter((reference) => reference.kind === 'studio_file') ?? []
  return files.length === 1 ? files[0] : undefined
}

/** Only the producer's dispatch-frozen authority may authorize the accepted file. */
function acceptedArtifactAuthority(
  agents: ManagedAgentSource,
  targetAgentId: string,
  decision: string,
  artifact: ArtifactRef,
  identity: { systemId: string; sessionId: string },
  /** The authority frozen when the producing node's turn opened; the only root source. */
  frozenAuthority: { executionHostId: string; approvedRoot: string } | null,
  isolatedBinding?: NativeSessionBinding
): WorkflowReviewArtifactAuthority | undefined {
  if (decision !== 'accept') {
    return undefined
  }
  // Why the frozen authority and not the agent row: the agent's registered workspace is mutable,
  // so resolving the root now would let an execution that later widened (or moved) its workspace
  // redefine which root an already-accepted file belongs to. The root that authorized the run was
  // frozen at dispatch; if this row carries none the artifact is unverifiable and must be refused
  // rather than re-derived from current state.
  if (!frozenAuthority?.approvedRoot) {
    throw new Error('workflow_review_accepted_artifact_root_unavailable')
  }
  // The current registry may still be consulted as a *qualification* check (that this build may
  // read the host), but it is never the source of the root. Only a host this machine reads is
  // accepted; a frozen remote host is refused here rather than claimed as local.
  if (frozenAuthority.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    throw new Error('workflow_review_accepted_artifact_host_untrusted')
  }
  const agent = agents.getManagedAgentInstances().find((item) => item.id === targetAgentId)
  // The identity guard: the frozen root belongs to the session that produced the draft. A current
  // registry row bound to a DIFFERENT session cannot certify this run's artifact root.
  const binding =
    isolatedBinding ?? (agent ? nativeSessionBindingForManagedAgent(agent, agents) : null)
  if (
    !agent ||
    !binding ||
    binding.agent !== identity.systemId ||
    binding.sessionId !== identity.sessionId ||
    (isolatedBinding &&
      (isolatedBinding.managedAgentId !== targetAgentId || agent.system !== identity.systemId))
  ) {
    throw new Error('workflow_review_accepted_artifact_identity_mismatch')
  }
  const approvedRoot = frozenAuthority.approvedRoot
  let verified: ArtifactRef | null = null
  try {
    verified = nativeLocalFileArtifactRef({
      binding: { ...binding, cwd: approvedRoot },
      rawPath: fileURLToPath(artifact.uri),
      sourceId: artifact.refId,
      allowAbsolute: true
    })
  } catch {
    // Invalid or remote file URIs cannot certify a local accepted root.
  }
  if (!verified || verified.sha256 !== artifact.sha256) {
    throw new Error('workflow_review_accepted_artifact_root_mismatch')
  }
  return {
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    approvedRoot
  }
}

export function buildWorkflowReviewNativePromotion(input: {
  intentId: string
  /** Rework rounds must revise exactly the draft the previous review left in the contract. */
  expectedDraftRefId?: string
  evidence: ReturnType<typeof readWorkflowReviewVerdictEvidence>
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
  /**
   * The accepting agent's current registration, used ONLY as a qualification check on an accept:
   * that the frozen root's host is one this build may read, and that the current session matches
   * the one that produced the draft. The root itself comes from the authority frozen at dispatch,
   * never from this registry. Optional so the read-only delivery certifier can reconstruct the
   * promotion without a live registry; when absent the authority is simply not reconstructed.
   */
  agents?: ManagedAgentSource
}) {
  const intent = input.kernel.getWorkflowReviewIntent(input.intentId)
  const run = input.authority.get(input.evidence.workflowRunId)
  const binding = input.authority.getExecutionIdentity(input.evidence.workflowRunId)
  if (
    !intent ||
    !run ||
    !binding ||
    run.status !== 'completed' ||
    intent.workflowRunId !== run.workflowRunId
  ) {
    throw new Error('workflow_review_native_promotion_run_mismatch')
  }
  // A rework round must revise exactly the draft the previous round left in the contract. The
  // round's own evidence is the *new* draft, so the precondition is checked against the
  // contract, and round 0 has no precondition because nothing precedes it.
  const contract = input.kernel.getWorkflowReviewContract(intent.contractId)
  if (
    input.expectedDraftRefId !== undefined &&
    // Exact retries are checked against the immutable promotion snapshot by the store.
    !input.kernel.getWorkflowReviewNativePromotion(intent.intentId) &&
    (intent.round !== contract?.reworkCount || contract.draftRefId !== input.expectedDraftRefId)
  ) {
    throw new Error('workflow_review_native_promotion_draft_sequence_mismatch')
  }
  // The authority frozen at dispatch for a node, or null for a row that predates freezing.
  // Read beside the participant rather than inside it: a participant's identity is its
  // provider/session/nativeBinding, and adding a non-identity field there would leak into the
  // strict participants schema that the promotion store and certifier compare.
  const frozenAuthorityFor = (agentId: string) => {
    const definition = run.definition.nodes.find((node) => node.task?.targetAgentId === agentId)
    return definition
      ? (input.authority.getNodeExecutionIdentity(run.workflowRunId, definition.id)?.authority ??
          null)
      : null
  }
  const participant = (agentId: string) => {
    const definition = run.definition.nodes.find((node) => node.task?.targetAgentId === agentId)
    const node =
      definition && input.authority.getNodeExecutionIdentity(run.workflowRunId, definition.id)
    if (!node?.completion || node.targetAgentId !== agentId) {
      throw new Error('workflow_review_native_promotion_identity_missing')
    }
    return {
      actorId: `studio:managed-agent:${agentId}`,
      systemId: node.provider,
      sessionId: node.sessionId,
      nativeBinding: {
        workflowRunId: run.workflowRunId,
        nodeId: node.nodeId,
        taskId: node.taskId,
        dispatchId: node.completion.dispatchId,
        turnId: node.completion.turnId
      }
    }
  }
  const acceptedArtifact = acceptedFileArtifact(
    run,
    input.evidence.draftRefId,
    input.evidence.verdict.decision
  )
  const acceptedAuthority =
    acceptedArtifact && input.agents
      ? acceptedArtifactAuthority(
          input.agents,
          intent.executorAgentId,
          input.evidence.verdict.decision,
          acceptedArtifact,
          participant(intent.executorAgentId),
          frozenAuthorityFor(intent.executorAgentId),
          input.authority.getNodeExecutionIdentity(
            run.workflowRunId,
            run.definition.nodes.find(
              (node) => node.task?.targetAgentId === intent.executorAgentId
            )!.id
          )?.isolatedBinding
        )
      : undefined
  return {
    intentId: intent.intentId,
    workflowRunId: run.workflowRunId,
    workflowBinding: WorkflowReviewRunBindingSchema.parse({
      executionAuthority: run.executionAuthority,
      nativeRunId: binding.nativeRunId,
      correlationId: binding.correlationId,
      definitionVersion: binding.definitionVersion,
      executionPlanHash: binding.executionPlanHash,
      ...(binding.n8nExecution ? { n8nExecution: binding.n8nExecution } : {})
    }),

    participants: {
      coordinator: intent.coordinator,
      executor: participant(intent.executorAgentId),
      reviewer: participant(intent.reviewerAgentId)
    },
    draftRefId: input.evidence.draftRefId,
    ...(acceptedArtifact ? { acceptedArtifact } : {}),
    ...(acceptedAuthority ? { acceptedArtifactAuthority: acceptedAuthority } : {}),
    reviewRefId: input.evidence.reviewRefId,
    decision: input.evidence.verdict.decision,
    transitionedAt: run.updatedAt
  }
}
