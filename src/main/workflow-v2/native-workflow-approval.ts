import type { WorkflowNodeDefinition } from '../../shared/agent-studio/workflow-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type { DecisionGateRow, TaskRow } from '../runtime/orchestration/types'
import { workflowFailureCode } from '../workflow/workflow-data-plane-utils'

export type WorkflowApprovalSpec = NonNullable<WorkflowNodeDefinition['approvalPrompt']>
export type NativeApprovalDecision = 'approve' | 'reject'

const APPROVAL_TASK_SPEC_PREFIX = 'approval:'

/**
 * An approval node's work is a human decision rather than a provider turn, so its Task spec
 * *is* the question. Nothing dispatches it: the gate is the whole of its execution.
 *
 * Exported because the driver verifies a bound Task still carries the question its node
 * declares, and the spec is the only durable copy of it on the Task row.
 */
export function approvalTaskSpec(prompt: WorkflowApprovalSpec): string {
  return `${APPROVAL_TASK_SPEC_PREFIX}${prompt}`
}

export function isApprovalTaskSpec(spec: string): boolean {
  return spec.startsWith(APPROVAL_TASK_SPEC_PREFIX)
}

/**
 * The decision is stored in the gate's free-form `resolution` column rather than a new one, so
 * the actor survives without a schema change. `DecisionGateRow` has no `resolved_by`.
 */
export function nativeApprovalResolution(
  decision: NativeApprovalDecision,
  actorId: string
): string {
  return `${decision}:${actorId}`
}

export type NativeApprovalDecisionRecord = Readonly<{
  decision: NativeApprovalDecision
  actorId: string
}>

/**
 * Returns null for a resolution this module did not write — a legacy free-form gate answer —
 * so an unparsable value is reported as "no native decision" rather than a wrong one.
 */
export function parseNativeApprovalResolution(
  resolution: string | null
): NativeApprovalDecisionRecord | null {
  if (!resolution) {
    return null
  }
  const separator = resolution.indexOf(':')
  if (separator === -1) {
    return null
  }
  const decision = resolution.slice(0, separator)
  const actorId = resolution.slice(separator + 1)
  if ((decision !== 'approve' && decision !== 'reject') || actorId.length === 0) {
    return null
  }
  return { decision, actorId }
}

export function findPendingGate(db: OrchestrationDb, taskId: string): DecisionGateRow | undefined {
  return db.listGates({ taskId, status: 'pending' }).at(-1)
}

export function findLatestGate(db: OrchestrationDb, taskId: string): DecisionGateRow | undefined {
  return db.listGates({ taskId }).at(-1)
}

/**
 * True once a node's declared delay has elapsed for its open gate.
 *
 * Why the gate's own creation time and not the run's: the delay is a promise made when the
 * question was asked, so measuring from the run start would expire a gate before it ever opened.
 */
export function nativeApprovalDeadlinePassed(input: {
  gate: Pick<DecisionGateRow, 'created_at'>
  expiresInMs: number | undefined
  at: string
}): boolean {
  if (!input.expiresInMs) {
    return false
  }
  return Date.parse(input.at) >= Date.parse(input.gate.created_at) + input.expiresInMs
}

/**
 * Expires an open gate: the question closes and the Task fails, so the run stops waiting on it.
 *
 * Why not leave this to the decision path alone: a pending gate keeps asking on the attention
 * surface, and nothing else ever moves a node whose author gave it a deadline.
 */
export function expireNativeApprovalNode(input: { db: OrchestrationDb; taskId: string }): boolean {
  if (!closeNativeApprovalGate(input.db, input.taskId, 'expired:workflow_approval_expired')) {
    return false
  }
  input.db.updateTaskStatus(input.taskId, 'failed', 'workflow_approval_expired')
  return true
}

export type NativeApprovalNodeState = Readonly<{
  /** True only while an undecided gate exists; otherwise the Task's own status decides. */
  waiting: boolean
  approvalId?: string
  approvedBy?: string
  approvedAt?: string
}>

/**
 * Projects one approval node. The gate — not the Task — is the authority on "waiting", because
 * `blocked` alone is also how a fan-in Task records a materialization failure.
 *
 * Why the pending check is trusted over the Task's status: `reblockTasksWithPendingGates`
 * restores the pairing on every coordinator pass, so a pending gate implies a blocked Task.
 */
export function projectNativeApprovalNodeState(
  db: OrchestrationDb,
  task: TaskRow
): NativeApprovalNodeState {
  const pending = findPendingGate(db, task.id)
  if (pending) {
    return { waiting: true, approvalId: pending.id }
  }
  const latest = findLatestGate(db, task.id)
  const decided = parseNativeApprovalResolution(latest?.resolution ?? null)
  const resolvedAt = decided ? exposeUtcTimestamp(latest?.resolved_at ?? null) : null
  return {
    waiting: false,
    ...(latest ? { approvalId: latest.id } : {}),
    ...(decided ? { approvedBy: decided.actorId } : {}),
    ...(resolvedAt ? { approvedAt: resolvedAt } : {})
  }
}

/**
 * Opens the node's gate. Refuses if the Task already carries any gate.
 *
 * Why any gate rather than only a pending one: a `ready` Task with a gate already on it means a
 * previous decision failed to settle it. Opening a second gate would re-ask a question the run
 * has answered, so this fails closed and names the inconsistency instead.
 */
export function openNativeApprovalGate(
  db: OrchestrationDb,
  input: { taskId: string; prompt: string }
): DecisionGateRow {
  if (findLatestGate(db, input.taskId)) {
    throw new Error('workflow_native_approval_gate_conflict')
  }
  return db.createGate({ taskId: input.taskId, question: input.prompt })
}

export type NativeApprovalResolutionInput = Readonly<{
  db: OrchestrationDb
  taskId: string
  actorId: string
  decision: NativeApprovalDecision
}>

/**
 * Decides one approval node: the gate is resolved and the Task is settled in the same
 * synchronous step, so no reader can observe the Task back in `ready`.
 *
 * Why that matters: `resolveGate` returns the Task to `ready` — the exact state the drive opens
 * a gate from — so an unsettled decision would be re-asked as a fresh question.
 */
export function resolveNativeApprovalNode(input: NativeApprovalResolutionInput): DecisionGateRow {
  const pending = findPendingGate(input.db, input.taskId)
  if (!pending) {
    throw new Error('workflow_approval_not_pending')
  }
  const gate = input.db.resolveGate(
    pending.id,
    nativeApprovalResolution(input.decision, input.actorId)
  )
  if (!gate) {
    throw new Error('workflow_approval_not_pending')
  }
  settleDecidedTask(input)
  return gate
}

function settleDecidedTask(input: NativeApprovalResolutionInput): void {
  const rejected = input.decision === 'reject'
  try {
    input.db.updateTaskStatus(
      input.taskId,
      rejected ? 'failed' : 'completed',
      // Why the actor is in the failure reason: it mirrors the legacy path's
      // `rejected_by_<actor>` so both authorities report a rejection identically.
      rejected ? `rejected_by_${input.actorId}` : undefined
    )
  } catch (error) {
    // Why fail closed: the gate is already resolved, so a Task left `ready` would re-open a
    // question that was just answered. A named failure is the lesser evil.
    input.db.updateTaskStatus(
      input.taskId,
      'failed',
      `workflow_native_approval_settle_failed:${workflowFailureCode(error)}`
    )
    throw error
  }
}

/**
 * Closes a pending gate without deciding it, for a run being cancelled.
 *
 * Why it must not be left pending: an abandoned gate keeps asking for a decision the run has
 * already given up on, and the coordinator's attention surface reads every pending gate.
 *
 * Why the Task is not touched: the caller is failing it, and `resolveGate` would return it to
 * `ready` first — the one state a cancelled run must not leave behind.
 */
export function closeNativeApprovalGate(
  db: OrchestrationDb,
  taskId: string,
  resolution: string
): boolean {
  const pending = findPendingGate(db, taskId)
  if (!pending) {
    return false
  }
  db.abandonGate(pending.id, resolution)
  return true
}
