import { sha256 } from '../sha256'
import { taskBusScopeId } from './task-bus-types'

/**
 * The one pure identity rule for a task result scope, shared verbatim by the main writer and the
 * renderer reader.
 *
 * Why this lives in shared and not beside either caller: a Task Bus receipt writes a task's result
 * references under a scope id that is a function of the task's identity AND its dispatch attempt,
 * and the renderer must recognise exactly the ids the writer recorded. Two implementations of that
 * function would drift silently — the renderer would start rejecting a native run's own artifacts as
 * `scope_mismatch` the moment the writer's format changed — so both sides call this instead.
 *
 * Why it is hash-based and pure: the attempt id must stay bounded and fixed-width even when task,
 * run and dispatch ids are long, so it digests them rather than concatenating. `sha256` here is the
 * repository's dependency-free synchronous implementation (identical to Node's
 * `createHash('sha256').update(value).digest('hex')`), which keeps this module loadable in the
 * renderer bundle where `node:crypto` is unavailable.
 */
export function hashRef(namespace: string, ...values: string[]): string {
  const bytes = sha256(new TextEncoder().encode([namespace, ...values].join('\u0000')))
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex.slice(0, 24)
}

/** The non-attempt task scope: the external `taskId:runId` key, hashed only when it is too long. */
export function taskBusReferenceScopeId(record: { taskId: string; runId: string }): string {
  const taskKey = taskBusScopeId(record.taskId, record.runId)
  return taskKey.length <= 200
    ? taskKey
    : `task-run:${hashRef('task-run', record.taskId, record.runId)}`
}

/**
 * The per-attempt task scope. Distinct for every dispatch of the same task, so a retried attempt's
 * artifacts never collide with the previous attempt's under one refId.
 */
export function taskBusAttemptScopeId(taskId: string, runId: string, dispatchId: string): string {
  return `task-run-attempt:${hashRef('task-run-attempt', taskId, runId, dispatchId)}`
}

/** The scope id a node's own result/artifact refs carry, or undefined when the node has no task. */
export function nodeTaskResultScopeId(node: WorkflowNodeIdentity): string | undefined {
  if (!node.taskId || !node.runId) {
    return undefined
  }
  return node.dispatchId
    ? taskBusAttemptScopeId(node.taskId, node.runId, node.dispatchId)
    : taskBusReferenceScopeId({ taskId: node.taskId, runId: node.runId })
}

/** The fields the identity rule reads off a workflow node run. */
export type WorkflowNodeIdentity = {
  taskId?: string
  runId?: string
  dispatchId?: string
  attempts: number
}

/**
 * Whether `scopeId` is a scope this node is allowed to have produced, mirroring the main-process
 * gate verbatim.
 *
 * Why the legacy branch is guarded rather than a general fallback: a ref carrying the plain
 * `taskId:runId` key is only the current attempt when the node never recorded a dispatch (a
 * non-native run) or when its single attempt has one. A node that has retried more than once and
 * still carries no dispatch id is ambiguous, and a scope that merely resembles the legacy key must
 * not be accepted for it — an unclear identity fails closed rather than matching a guess.
 */
export function matchesNodeTaskResultScopeId(node: WorkflowNodeIdentity, scopeId: string): boolean {
  const { taskId, runId } = node
  if (!taskId || !runId || (node.dispatchId && node.attempts < 1)) {
    return false
  }
  const currentScopeId = nodeTaskResultScopeId(node)
  if (!currentScopeId || (node.attempts > 1 && !node.dispatchId)) {
    return false
  }
  if (scopeId === currentScopeId) {
    return true
  }
  return (
    Boolean(node.dispatchId) &&
    node.attempts === 1 &&
    scopeId === taskBusReferenceScopeId({ taskId, runId })
  )
}
