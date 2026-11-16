import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  matchesNodeTaskResultScopeId,
  nodeTaskResultScopeId,
  taskBusAttemptScopeId,
  taskBusReferenceScopeId
} from './workflow-artifact-scope'

// The main writer derives scope ids with node:crypto; the renderer must derive byte-identical
// ids without it. If these ever diverge the renderer rejects a native run's own artifacts, so the
// equivalence is asserted directly rather than assumed.
function nodeHash(namespace: string, ...values: string[]): string {
  return createHash('sha256')
    .update([namespace, ...values].join('\u0000'))
    .digest('hex')
    .slice(0, 24)
}

describe('workflow artifact scope identity matches the main-process writer', () => {
  it('derives the attempt scope id identically to createHash for plain ids', () => {
    expect(taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1')).toBe(
      `task-run-attempt:${nodeHash('task-run-attempt', 'task-1', 'run-1', 'dispatch-1')}`
    )
  })

  it('derives the attempt scope id identically for non-ASCII ids', () => {
    expect(taskBusAttemptScopeId('任务', '运行', '调度')).toBe(
      `task-run-attempt:${nodeHash('task-run-attempt', '任务', '运行', '调度')}`
    )
  })

  it('keeps the bounded legacy key verbatim and hashes only when it overflows', () => {
    expect(taskBusReferenceScopeId({ taskId: 'task-1', runId: 'run-1' })).toBe('task-1:run-1')
    const long = taskBusReferenceScopeId({ taskId: 't'.repeat(150), runId: 'r'.repeat(150) })
    expect(long).toBe(`task-run:${nodeHash('task-run', 't'.repeat(150), 'r'.repeat(150))}`)
  })

  it('distinguishes each attempt of the same task', () => {
    expect(taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1')).not.toBe(
      taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-2')
    )
  })
})

describe('matchesNodeTaskResultScopeId mirrors the main gate', () => {
  const attemptScope = taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1')
  const legacyScope = taskBusReferenceScopeId({ taskId: 'task-1', runId: 'run-1' })

  it('accepts the current attempt scope for a dispatched node', () => {
    expect(
      matchesNodeTaskResultScopeId(
        { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1', attempts: 2 },
        attemptScope
      )
    ).toBe(true)
  })

  it('accepts the legacy key only for a single-attempt dispatched node', () => {
    expect(
      matchesNodeTaskResultScopeId(
        { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1', attempts: 1 },
        legacyScope
      )
    ).toBe(true)
    expect(
      matchesNodeTaskResultScopeId(
        { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1', attempts: 2 },
        legacyScope
      )
    ).toBe(false)
  })

  it('accepts the legacy key for a node that never recorded a dispatch', () => {
    expect(
      matchesNodeTaskResultScopeId({ taskId: 'task-1', runId: 'run-1', attempts: 1 }, legacyScope)
    ).toBe(true)
  })

  it('fails closed when the identity is ambiguous or absent', () => {
    expect(matchesNodeTaskResultScopeId({ attempts: 1 }, legacyScope)).toBe(false)
    expect(
      matchesNodeTaskResultScopeId({ taskId: 'task-1', runId: 'run-1', attempts: 3 }, legacyScope)
    ).toBe(false)
    expect(
      matchesNodeTaskResultScopeId(
        { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1', attempts: 0 },
        attemptScope
      )
    ).toBe(false)
  })

  it('rejects a foreign attempt scope', () => {
    expect(
      matchesNodeTaskResultScopeId(
        { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1', attempts: 1 },
        taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-9')
      )
    ).toBe(false)
  })

  it('nodeTaskResultScopeId prefers the attempt scope when a dispatch is recorded', () => {
    expect(
      nodeTaskResultScopeId({
        taskId: 'task-1',
        runId: 'run-1',
        dispatchId: 'dispatch-1',
        attempts: 2
      })
    ).toBe(attemptScope)
    expect(nodeTaskResultScopeId({ taskId: 'task-1', runId: 'run-1', attempts: 1 })).toBe(
      legacyScope
    )
    expect(nodeTaskResultScopeId({ attempts: 1 })).toBeUndefined()
  })
})
