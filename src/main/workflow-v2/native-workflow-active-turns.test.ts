import { describe, expect, it } from 'vitest'

import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NativeWorkflowTurnRegistry } from './native-workflow-active-turns'

describe('NativeWorkflowTurnRegistry', () => {
  it('keeps two nodes of one run from overwriting each other', () => {
    const turns = new NativeWorkflowTurnRegistry()
    const left = turn('provider-left')
    const right = turn('provider-right')

    turns.openTurn('run-1', 'left', left)
    turns.openTurn('run-1', 'right', right)

    // Why this is the whole point: a run-scoped map held only `right` here, so cancelling
    // the run aborted the wrong session for whichever node was visited first.
    expect(turns.findTurn('run-1', 'left')).toBe(left)
    expect(turns.findTurn('run-1', 'right')).toBe(right)

    turns.closeTurn('run-1', 'left')

    expect(turns.findTurn('run-1', 'left')).toBeUndefined()
    // One node settling must not take its sibling's turn with it.
    expect(turns.findTurn('run-1', 'right')).toBe(right)
  })

  it('scopes a cancellation request to the node that was cancelled', () => {
    const turns = new NativeWorkflowTurnRegistry()

    turns.requestCancellation('run-1', 'right')

    expect(turns.isCancellationRequested('run-1', 'right')).toBe(true)
    // A sibling node of the same run keeps running.
    expect(turns.isCancellationRequested('run-1', 'left')).toBe(false)
    // So does the same node id under a different run.
    expect(turns.isCancellationRequested('run-2', 'right')).toBe(false)

    turns.clearCancellation('run-1', 'right')
    expect(turns.isCancellationRequested('run-1', 'right')).toBe(false)
  })

  it('keeps ids that a delimiter-joined key would collide on', () => {
    const turns = new NativeWorkflowTurnRegistry()
    const first = turn('provider-first')
    const second = turn('provider-second')

    // Why: an id is bounded in length but not in characters, so the obvious
    // `${workflowRunId}:${nodeId}` would read both of these pairs as `a:b:c` — and one
    // run's cancel would then abort a session belonging to another run.
    turns.openTurn('a:b', 'c', first)
    turns.openTurn('a', 'b:c', second)
    turns.requestCancellation('a:b', 'c')

    expect(turns.findTurn('a:b', 'c')).toBe(first)
    expect(turns.findTurn('a', 'b:c')).toBe(second)
    expect(turns.isCancellationRequested('a:b', 'c')).toBe(true)
    expect(turns.isCancellationRequested('a', 'b:c')).toBe(false)
  })
})

function turn(sessionId: string): {
  adapter: NativeSessionAdapter
  binding: NativeSessionBinding
} {
  return { adapter: {} as NativeSessionAdapter, binding: { agent: 'grok', sessionId } }
}
