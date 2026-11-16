import { fileUriToFilesystemPath } from '../../../../shared/file-uri-path'
import { isPathInsideOrEqual } from '../../../../shared/cross-platform-path'
import { matchesNodeTaskResultScopeId } from '../../../../shared/agent-studio/workflow-artifact-scope'
import type { ArtifactRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import type { WorkflowArtifactEvidence } from './workflow-run-evidence'

/**
 * Artifact evidence for a node read straight off the node's own refs, with no Task Bus receipt.
 *
 * Why this exists beside resolveWorkflowRunEvidence: an artifact the node itself carries is real
 * evidence even when the Task Bus receipt that would normally corroborate it is absent — for a
 * native run whose receipt is not projected into this surface, the node's own artifactRefs are the
 * only source, and dropping them left a genuinely accepted artifact with no way to open it.
 *
 * Why the trusted context comes from the definition, not from the Agent list: a ManagedAgentInstance
 * is a roster entry, and the first one that happens to carry a workspacePath says nothing about where
 * THIS artifact came from — binding to it made the locatable verdict flip when the roster reordered,
 * and still opened a path when the roster was empty. The plan-time task spec is what is actually
 * bound to the node: task.workspaceId names the workspace the artifact must live in and
 * task.targetAgentId names its producer, both declared when the node was authored.
 *
 * Why scope and workspace are judged as ONE source at a time rather than two independent sets: a ref
 * is locatable only when a single declared producer both recorded the scope the ref carries AND owns
 * the workspace the ref resolves inside. Checking the two against separate sets let an artifact whose
 * scope belonged to producer A be located against producer B's workspace, which is exactly the
 * cross-wiring this surface must not present as evidence. Each candidate source is therefore a
 * {node, workspace} pair, and a matching workspace from an unrelated task never rescues a ref whose
 * scope matched nothing.
 *
 * Why a matching scope+workspace is still not enough (reference membership): the whole point of this
 * surface is provenance. A ref whose scope and path merely look right could be fabricated — a
 * fan-in node that exposes "the refs its dependencies produced" is only trustworthy if each of those
 * refs is actually present in the producer node's own persisted artifactRefs. Scope ownership says
 * "this task could have produced it"; membership says "this task's record says it did". The main
 * process gate (workflow-data-plane materializeArtifacts) likewise refuses a ref it cannot bind to a
 * task's recorded identity, so the renderer mirrors it: without the producer's own record the ref is
 * shown as a record only, with locating withheld.
 */
export function resolveNodeArtifactEvidence(input: {
  node: WorkflowNodeRun
  run: WorkflowRunRecord
  agents: readonly ManagedAgentInstance[]
}): WorkflowArtifactEvidence[] {
  const { node, run, agents } = input
  const { sources, declared } = trustedSources({ node, run, agents })
  return (node.artifactRefs ?? []).map((reference) => ({
    reference,
    ...artifactAvailability({ reference, sources, declared })
  }))
}

/**
 * One declared producer: the run identity whose scope its refs carry, the workspace it owns, and the
 * artifact refs its own persisted record lists — the evidence that it actually produced them.
 *
 * The workspace is null when the source is declared by the plan but no live Agent currently owns it,
 * which is a different fact ("producer absent") from a ref belonging to no declared source.
 */
type TrustedSource = {
  identity: Pick<WorkflowNodeRun, 'taskId' | 'runId' | 'dispatchId' | 'attempts'>
  workspacePath: string | null
  /** The producer node's own recorded artifactRefs; a ref must appear here to be locatable. */
  artifactRefs: readonly ArtifactRef[]
}

/**
 * The declared producer sources a node's refs may legitimately come from.
 *
 * A task node's own task is its source. A fan-in node has no task of its own — completeFanInNode
 * copies its dependencies' refs onto it — so its sources are those of every node it aggregates,
 * reached by walking `dependsOn` transitively: a chained fan-in's dependency is itself a fan-in that
 * copied refs from further upstream, and stopping at the first hop would reject the very artifacts
 * the chain was built to surface. The walk is bounded by the nodes present in the run, so a cyclic or
 * dangling dependsOn cannot loop.
 *
 * A fan-in node's own refs are NOT a source of membership for itself: a fan-in produced no artifact,
 * so its artifactRefs cannot vouch for anything — membership is checked only against the task nodes
 * the walk reaches.
 */
function trustedSources(input: {
  node: WorkflowNodeRun
  run: WorkflowRunRecord
  agents: readonly ManagedAgentInstance[]
}): { sources: TrustedSource[]; declared: boolean } {
  const { node, run, agents } = input
  const definitions = new Map(run.definition.nodes.map((definition) => [definition.id, definition]))
  const runs = new Map(run.nodes.map((entry) => [entry.nodeId, entry]))
  // A task node is its own producer; a fan-in is a pass-through, so only the task nodes it reaches
  // may vouch for the refs it exposes.
  const sourceNodes: WorkflowNodeRun[] = []
  const visited = new Set<string>()
  const collect = (candidate: WorkflowNodeRun): void => {
    if (visited.has(candidate.nodeId)) {
      return
    }
    visited.add(candidate.nodeId)
    if (candidate.kind === 'task') {
      sourceNodes.push(candidate)
      return
    }
    // A fan-in exposes its dependencies' artifacts, so its refs may carry any upstream producer's
    // scope; a task node's refs are its own and the walk stops there.
    if (candidate.kind !== 'fan_in') {
      return
    }
    for (const dependencyId of definitions.get(candidate.nodeId)?.dependsOn ?? []) {
      const dependency = runs.get(dependencyId)
      if (dependency) {
        collect(dependency)
      }
    }
  }
  collect(node)

  // "declared" means the plan named a producer for this node's closure — a task on a visited node,
  // or a dependsOn that names one — whether or not that producer's node or Agent can be resolved.
  // It separates "nothing was ever declared" (no trusted source to compare against) from "a producer
  // was declared, but this ref matches none of them", which is a genuine scope mismatch.
  const declared =
    sourceNodes.some((source) => Boolean(definitions.get(source.nodeId)?.task)) ||
    [...visited].some((id) => Boolean(definitions.get(id)?.dependsOn.length))
  const sources = sourceNodes
    .map((source) => trustedSourceFor(source, definitions.get(source.nodeId), agents))
    .filter((source): source is TrustedSource => source !== null)
  return { sources, declared }
}

/**
 * The workspace a source's artifacts must resolve inside, matched to a live Agent by BOTH workspace
 * and producer identity.
 *
 * Why both ids and not just the workspaceId: the workspaceId binds the path, the targetAgentId binds
 * the producer, and an Agent that shares the workspace but is not the declared producer is a
 * different instance whose deletion must not silently change this node's verdict. When no declared
 * task or matching Agent is present there is no trusted workspace, and the ref is shown as a record
 * without a locate action rather than opened against an unrelated Agent's workspace.
 */
function trustedSourceFor(
  source: WorkflowNodeRun,
  definition: WorkflowNodeDefinition | undefined,
  agents: readonly ManagedAgentInstance[]
): TrustedSource | null {
  const task = definition?.task
  if (!task || !source.taskId || !source.runId) {
    return null
  }
  const agent = agents.find(
    (candidate) => candidate.id === task.targetAgentId && candidate.workspaceId === task.workspaceId
  )
  return {
    identity: {
      taskId: source.taskId,
      runId: source.runId,
      dispatchId: source.dispatchId,
      attempts: source.attempts
    },
    workspacePath: agent?.workspacePath ?? null,
    artifactRefs: source.artifactRefs ?? []
  }
}

function artifactAvailability(input: {
  reference: ArtifactRef
  sources: readonly TrustedSource[]
  declared: boolean
}): Pick<WorkflowArtifactEvidence, 'availability' | 'localPath'> {
  const { reference, sources, declared } = input
  // The producer's scope kind must be `task`, exactly as the main-process gate requires: a ref
  // whose kind is `workflow` (or anything else) is not a task result, and must never be located
  // merely because its id happens to match a task scope.
  if (reference.scope.kind !== 'task') {
    return { availability: 'scope_mismatch' }
  }
  // Nothing was declared for this node's closure: no producer identity exists to compare the ref
  // against, so the honest reading is "no trusted source" rather than "a known scope that differs"
  // — scope_mismatch would assert a comparison that never happened.
  if (!declared) {
    return { availability: 'missing_agent' }
  }
  // Grouped provenance: the ref must match the scope of a source, and is then judged against THAT
  // source's workspace — never a workspace pooled from a different task.
  const source = sources.find((candidate) =>
    matchesNodeTaskResultScopeId(candidate.identity, reference.scope.id)
  )
  if (!source) {
    return { availability: 'scope_mismatch' }
  }
  // Membership: the ref must be present in the matched producer's OWN recorded artifactRefs. Scope
  // ownership alone only proves the task could have produced it; the producer's record is what says
  // it did. A ref absent from every matching source is not evidence this run produced it.
  if (!source.artifactRefs.some((recorded) => sameArtifactReference(recorded, reference))) {
    return { availability: 'not_consumed' }
  }
  const local = localPathFor(reference)
  if (local.availability !== 'available') {
    return local
  }
  // The producer is declared but no live Agent owns its workspace; the ref cannot be located, and
  // the reason is the absent producer rather than the location.
  if (!source.workspacePath) {
    return { availability: 'missing_agent' }
  }
  if (!isPathInsideOrEqual(source.workspacePath, local.localPath!)) {
    return { availability: 'outside_workspace' }
  }
  return local
}

/**
 * Whether two references are the same recorded artifact, compared on the identity fields a producer
 * record pins. `refId` alone is not enough: the same id with a different URI or hash is a different
 * artifact, and accepting it would let a rewritten reference pass as the recorded one.
 */
function sameArtifactReference(recorded: ArtifactRef, reference: ArtifactRef): boolean {
  return (
    recorded.refId === reference.refId &&
    recorded.kind === reference.kind &&
    recorded.scope.kind === reference.scope.kind &&
    recorded.scope.id === reference.scope.id &&
    recorded.uri === reference.uri &&
    recorded.mediaType === reference.mediaType &&
    (recorded.sha256 ?? null) === (reference.sha256 ?? null) &&
    (recorded.byteLength ?? null) === (reference.byteLength ?? null)
  )
}

function localPathFor(
  reference: ArtifactRef
): Pick<WorkflowArtifactEvidence, 'availability' | 'localPath'> {
  if (reference.kind !== 'studio_file' || !reference.sha256) {
    return { availability: 'unsupported' }
  }
  let url: URL
  try {
    url = new URL(reference.uri)
  } catch {
    return { availability: 'unsupported' }
  }
  const localPath = fileUriToFilesystemPath(url)
  if (!localPath) {
    return { availability: 'unsupported' }
  }
  return { availability: 'available', localPath }
}
