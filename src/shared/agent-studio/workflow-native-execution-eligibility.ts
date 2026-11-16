import type { JsonValue, WorkflowDefinitionV2 } from './workflow-v2-types'

/**
 * The most attempts a native node may spend.
 *
 * Why this lives in shared rather than beside the admission policy that enforces it: it is a
 * product rule, not a main-process detail, and two places that must agree is one place that will
 * drift. The admission policy imports it from here; the renderer preview below reads it directly.
 *
 * Why this is a bound and not the legacy engine's unbounded count: a typo in a published workflow
 * should not be able to spin a provider a hundred times. Ten covers any workflow a person would
 * actually write while still refusing an absurd value by name.
 */
export const MAX_NATIVE_TASK_ATTEMPTS = 10

/**
 * Which node types the native path can execute at all.
 *
 * Why this list mirrors the mapper rather than the admission policy: the mapper is what turns a
 * V2 definition into a runnable graph, and it refuses `fan_out` by name and anything unknown by
 * name. A definition this preview calls eligible must therefore be one the mapper accepts, or the
 * renderer would offer a path that fails the moment it is taken.
 *
 * `fan_out` stays out deliberately. It has no producer and no legal consumer — it is an orphan
 * semantic, not a capability waiting to be switched on — so it is refused rather than mapped.
 */
const NATIVE_NODE_TYPES: readonly WorkflowDefinitionV2['nodes'][number]['type'][] = [
  'agent_task',
  'fan_in',
  'approval'
]

/**
 * Whether a published definition can run on the native path.
 *
 * This is the single eligibility predicate. It used to be two — this one for what native *could*
 * execute, and a narrower `isNativeSingleTaskWorkflow` for what might be routed to native without
 * asking — and the distance between them was the S3 legacy-exit blocker. That blocker is closed:
 * the only shape native refused while legacy could do it right was a retry budget above two, and
 * the retry loop was never bounded by the count in the first place, so the ceiling moved to match
 * what the loop actually supports. With no remaining gap, two predicates answering the same
 * question were a liability rather than a safeguard, and this one absorbed the other.
 */
export function isNativeExecutableWorkflow(definition: WorkflowDefinitionV2): boolean {
  const end = definition.nodes.find((node) => node.type === 'end')
  const nodeById = new Map(definition.nodes.map((node) => [node.id, node]))
  if (
    !end ||
    definition.edges.some(
      (edge) =>
        nodeById.get(edge.source.nodeId)?.type === 'approval' &&
        edge.source.port === 'rejected' &&
        edge.target.nodeId !== end.id
    )
  ) {
    return false
  }

  return definition.nodes.every((node) => {
    if (node.type === 'start' || node.type === 'end') {
      return true
    }
    if (!NATIVE_NODE_TYPES.includes(node.type)) {
      return false
    }
    if (node.type === 'agent_task') {
      return isWithinNativeTaskLimits(node.config)
    }
    // The runtime adapter cannot execute min_success; keep the preview at the same boundary.
    return node.type !== 'fan_in' || asRecord(node.config).require !== 'min_success'
  })
}

/**
 * The per-node limits the native path enforces, previewed here so a definition that would be
 * refused at `start()` is not offered as native in the first place.
 *
 * Why these and not the node count: admission used to refuse a graph with more than one task, a
 * fan-in or an approval, and that gate is gone — each of those now has its own native contract and
 * a real-provider proof. What survives is the part that was never about shape.
 */
function isWithinNativeTaskLimits(config: JsonValue): boolean {
  const task = asRecord(config)
  const target = asRecord(task.target)
  const retryPolicy = asRecord(task.retryPolicy)
  const output = asRecord(task.output)
  const bindings = asRecord(task.bindings)
  if (target.mode !== 'fixed_agent' || typeof target.agentId !== 'string') {
    return false
  }
  if (typeof task.promptTemplate !== 'string' || typeof task.legacyWorkspaceId !== 'string') {
    return false
  }
  // Why the same ceiling the admission policy enforces: a preview that called a three-attempt node
  // ineligible would withhold the native path from a graph the authority accepts, which is the
  // drift this file exists to prevent.
  const attempts = retryPolicy.maxAttempts
  if (typeof attempts !== 'number' || !Number.isInteger(attempts)) {
    return false
  }
  if (attempts < 1 || attempts > MAX_NATIVE_TASK_ATTEMPTS) {
    return false
  }
  if (output.mode !== 'reply_ref' && output.mode !== 'structured') {
    return false
  }
  return Object.values(bindings).every((value) => {
    const reference = asRecord(value)
    return reference.kind !== 'artifact'
  })
}

function asRecord(value: JsonValue | undefined): Record<string, JsonValue> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : {}
}
