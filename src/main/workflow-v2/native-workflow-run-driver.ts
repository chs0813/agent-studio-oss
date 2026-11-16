import {
  WorkflowDefinitionSchema,
  type WorkflowDefinition,
  type WorkflowNodeDefinition,
  type WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { TaskRow } from '../runtime/orchestration/types'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { workflowFailureCode } from '../workflow/workflow-data-plane-utils'
import { openNativeApprovalGate } from './native-workflow-approval'
import { settleReadyNativeWorkflowFanInTasks } from './native-workflow-fan-in-aggregation'
import type {
  NativeWorkflowExecutionBinding,
  NativeWorkflowExecutionBindingRepository,
  NativeWorkflowExecutionNodeBinding
} from './native-workflow-execution-binding-repository'

/** One node this driver may open a provider turn for. */
export type NativeWorkflowNodeTurnTarget = Readonly<{
  binding: NativeWorkflowExecutionBinding
  node: NativeWorkflowExecutionNodeBinding
  task: WorkflowTaskSpec
}>

export type NativeWorkflowRunDriverDeps = Readonly<{
  db: OrchestrationDb
  bindings: NativeWorkflowExecutionBindingRepository
  /** Aggregation and deferred-value owner; without it data-plane work must fail closed. */
  workflowDataPlane?: WorkflowDataPlane
  /**
   * Opens one node's provider turn and resolves once that turn has settled. The driver owns
   * *which* node runs next; the caller owns *how* a node's session is resolved and persisted.
   */
  startNodeTurn: (target: NativeWorkflowNodeTurnTarget) => Promise<void>
  /**
   * Re-checks the admission contract against the persisted definition before the first pass.
   * Optional only so the driver stays testable in isolation; the authority always supplies it.
   */
  assertAdmission?: (definition: WorkflowDefinition) => void
}>

export type NativeWorkflowRunDrive = Readonly<{
  /** Node ids whose turn this drive opened, in dispatch order. */
  dispatched: readonly string[]
  /** Passes that found work. The drive stops at the first pass that finds none. */
  passes: number
  /**
   * Node ids this drive deferred at least once because their provider handle was already
   * claimed in that pass, in first-deferral order.
   *
   * Why it is reported rather than left to inference: a deferred node stays `ready`, and
   * `ready` is also what a node that nothing will ever pick up looks like. This is the
   * evidence that a node waited on a handle rather than being stranded.
   */
  queued: readonly string[]
}>

/**
 * Drives one native Workflow run node by node until it is quiescent.
 *
 * Why a loop is needed at all: upstream `promoteReadyTasks` is what turns a completed
 * dependency into a `ready` Task, and settling a fan-in Task is what completes it. Neither of
 * those opens the next node's provider turn, so something must repeatedly ask "what is ready
 * now". This is that something — deliberately **not** the legacy dispatcher, which a native
 * run must never touch.
 *
 * Why a pass may leave `ready` nodes behind: a provider terminal handle admits a single active
 * dispatch, so when two sibling nodes resolve to one handle only the first is opened and the
 * other stays `ready` for a later pass. That is the queue, and it is why the pass count is not
 * simply the number of waves in the graph.
 *
 * Why the loop is still bounded by the node count: a pass that finds work always dispatches at
 * least one node, parks at least one approval node on its gate, or settles at least one fan-in
 * Task, and a node can only do any of those once. Deferring is not itself work, but a pass can
 * only defer after some node claimed a handle, and claiming always opens a turn — so a
 * deferring pass dispatched too. The node count therefore stays a tight bound and the guard is
 * defensive rather than a real limit.
 */
export async function driveNativeWorkflowRun(
  deps: NativeWorkflowRunDriverDeps,
  workflowRunId: string
): Promise<NativeWorkflowRunDrive> {
  const binding = deps.bindings.get(workflowRunId)
  if (!binding) {
    throw new Error('workflow_native_run_not_found')
  }
  // Why the persisted definition is parsed rather than trusted: it is the only durable record
  // of which node is a task and which is a fan-in, and a corrupted row must fail loudly.
  const definition = WorkflowDefinitionSchema.parse(JSON.parse(binding.definition_json))
  // Why admission is re-checked here and not only in `start()`: this drive is reachable on its
  // own (it is how a multi-node run is proven at all), and a graph that exceeded the retry or
  // output limits must be refused by name on *every* path, not just the one `start()` gates.
  deps.assertAdmission?.(definition)
  const dispatched: string[] = []
  const queued: string[] = []
  const queuedSeen = new Set<string>()
  let passes = 0
  for (let pass = 0; pass < binding.nodes.length + 1; pass += 1) {
    const outcome = await driveOnePass(deps, binding, definition, dispatched)
    for (const nodeId of outcome.queued) {
      // Why deduped: a node deferred once is usually deferred again in the next pass, and the
      // useful fact is *that* it waited, not how many passes it waited for.
      if (!queuedSeen.has(nodeId)) {
        queuedSeen.add(nodeId)
        queued.push(nodeId)
      }
    }
    if (!outcome.found) {
      return { dispatched, passes, queued }
    }
    passes += 1
  }
  throw new Error('workflow_native_advance_loop_guard')
}

type NativeWorkflowDrivePass = Readonly<{
  /** Whether this pass found any work. The drive stops at the first pass that finds none. */
  found: boolean
  /** Node ids this pass left for a later pass because their provider handle was taken. */
  queued: readonly string[]
}>

/**
 * One pass: open every `ready` node's work — a provider turn for a `task` node, a decision
 * gate for an `approval` node — wait for those turns, then settle every `ready` fan-in Task.
 *
 * Why the turns are opened before the first `await`: `start()` must return with the admitted
 * node already dispatched (the UI-cancellation contract depends on the turn being registered
 * by then), so the pass cannot begin by suspending.
 *
 * Why the fan-in settlement comes last: settling it completes a Task, which `promoteReadyTasks`
 * turns into a `ready` consumer — picking that consumer up in the *next* pass is equivalent and
 * keeps this pass's ordering claim simple.
 */
async function driveOnePass(
  deps: NativeWorkflowRunDriverDeps,
  binding: NativeWorkflowExecutionBinding,
  definition: { nodes: readonly WorkflowNodeDefinition[] },
  dispatched: string[]
): Promise<NativeWorkflowDrivePass> {
  const opened = openReadyNodeTurns(deps, binding, definition, dispatched)
  if (opened.turns.length > 0) {
    await Promise.all(opened.turns)
  }
  const settled = await settleReadyNativeWorkflowFanInTasks({
    db: deps.db,
    ...(deps.workflowDataPlane ? { workflowDataPlane: deps.workflowDataPlane } : {}),
    workflowRunId: binding.workflow_run_id
  })
  // Why `queued` is absent from this disjunction: a pass can only defer a node after another
  // node claimed that handle, and claiming always pushes a turn — so a deferring pass always
  // has `turns.length > 0`, and the clause could never change the answer.
  return {
    found: opened.turns.length > 0 || opened.waiting.length > 0 || settled.outcomes.length > 0,
    queued: opened.queued
  }
}

type NativeWorkflowReadyNodeOpenings = Readonly<{
  /** Provider turns this pass opened, already in flight. */
  turns: Promise<void>[]
  /** Approval nodes this pass parked on a gate, in graph order. */
  waiting: string[]
  /** Ready nodes this pass left alone because their provider handle was already claimed. */
  queued: string[]
}>

/**
 * Starts the work every node that is ready right now is due, without waiting for any of it.
 *
 * Why readiness is read from the native Task table and not from the run projection: `pending`
 * and `ready` both project as `queued`, so only the Task's own status can tell "may dispatch"
 * from "must wait for a dependency".
 *
 * Why a handle is claimed before the turn is opened: this pass opens every turn it admits
 * before the first `await`, so the set of handles it has taken is exactly the set of dispatches
 * in flight. Claiming here is what makes "one active dispatch per handle" hold for the whole
 * pass, instead of being discovered when the second dispatch is refused.
 */
function openReadyNodeTurns(
  deps: NativeWorkflowRunDriverDeps,
  binding: NativeWorkflowExecutionBinding,
  definition: { nodes: readonly WorkflowNodeDefinition[] },
  dispatched: string[]
): NativeWorkflowReadyNodeOpenings {
  const definitionNodeByNodeId = new Map(definition.nodes.map((node) => [node.id, node]))
  const bindingNodeByTaskId = new Map(
    binding.nodes.map((node) => [node.native_task_id, node] as const)
  )
  const claimedHandles = new Set<string>()
  const turns: Promise<void>[] = []
  const waiting: string[] = []
  const queued: string[] = []
  for (const task of deps.db.listTasks({ runId: binding.native_run_id, ready: true })) {
    const node = bindingNodeByTaskId.get(task.id)
    if (!node) {
      continue
    }
    const definitionNode = definitionNodeByNodeId.get(node.node_id)
    if (definitionNode?.kind === 'approval') {
      // Why a gate and not a turn: an approval node's work is a human decision, so becoming
      // `ready` means "ask now". The gate blocks the Task through `createGate`, which is the
      // same mechanism every other dependency wait uses. It takes no provider handle, so it
      // never contends with a task node for one.
      if (openApprovalGate(deps, task, definitionNode.approvalPrompt)) {
        waiting.push(node.node_id)
      }
      continue
    }
    // Why skip a non-task node: a `fan_in` node owns a Task too, and its work is aggregation
    // rather than a provider turn, so dispatching it here would invent a session for it.
    if (definitionNode?.kind !== 'task' || !definitionNode.task) {
      continue
    }
    const handle = providerHandleKey(definitionNode.task)
    if (claimedHandles.has(handle)) {
      // Why leave it `ready` rather than failing it: upstream `promoteReadyTasks` makes sibling
      // tasks ready together, so "two nodes want one handle" is a legal shape, not a broken
      // graph. The node keeps its Task and its position, and a later pass dispatches it.
      queued.push(node.node_id)
      continue
    }
    claimedHandles.add(handle)
    dispatched.push(node.node_id)
    turns.push(startNodeTurn(deps, { binding, node, task: definitionNode.task }))
  }
  return { turns, waiting, queued }
}

/**
 * The provider terminal handle a task node will dispatch on, derived *before* that dispatch.
 *
 * Why the target agent is the key: the authority resolves a node's provider binding from the
 * task spec alone (`nativeSessionBindingForManagedAgent` is a pure function of the Managed
 * Agent) and creates its dispatch with `assigneeHandle: provider:<agent>:<session>`. So two
 * nodes on one Managed Agent resolve to one handle, and `createDispatchContext` admits a single
 * active dispatch per handle.
 *
 * Why it cannot be read off the binding row instead: a node that has never been dispatched
 * carries `execution: null` — there is no session to read yet. The collision has to be decided
 * before the first of the two dispatches, not after it.
 */
function providerHandleKey(task: WorkflowTaskSpec): string {
  return `provider:${task.targetAgentId}`
}

/**
 * Parks one approval node on a decision gate, or fails that node if it cannot be parked.
 *
 * Why the failure is scoped to this node: a gate that cannot be opened has not dispatched
 * anything, so nothing is in flight to reconcile — and one such node must not strand its
 * siblings, which can still make progress.
 */
function openApprovalGate(
  deps: NativeWorkflowRunDriverDeps,
  task: TaskRow,
  prompt: string | undefined
): boolean {
  // Why this is checked rather than assumed: the persisted definition is parsed, and the schema
  // already requires a prompt for an approval node, so a missing one means a corrupted row.
  if (!prompt) {
    failNode(deps.db, task.id, 'workflow_native_task_graph_approval_prompt_required')
    return false
  }
  try {
    openNativeApprovalGate(deps.db, { taskId: task.id, prompt })
    return true
  } catch (error) {
    failNode(deps.db, task.id, workflowFailureCode(error))
    return false
  }
}

function startNodeTurn(
  deps: NativeWorkflowRunDriverDeps,
  target: NativeWorkflowNodeTurnTarget
): Promise<void> {
  return deps.startNodeTurn(target).catch((error: unknown) => {
    // Why fail the node rather than the drive: a node that cannot resolve its provider has not
    // been dispatched, so nothing is in flight to reconcile — and one such node must not strand
    // its siblings, which can still make progress.
    failNode(deps.db, target.node.native_task_id, workflowFailureCode(error))
  })
}

function failNode(db: OrchestrationDb, taskId: string, reason: string): void {
  const task = db.getTask(taskId)
  if (!task || ['completed', 'failed', 'blocked'].includes(task.status)) {
    return
  }
  db.updateTaskStatus(taskId, 'failed', reason)
}
