import { describe, expect, it, vi } from 'vitest'

import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'
import { reconcileCompletedWorkflowReviews } from './workflow-review-promotion-reconciliation'

/** The sweeper only reads three fields, so fixtures stay minimal and fully typed. */
function intent(input: {
  intentId: string
  status: string
  workflowRunId?: string
}): WorkflowReviewDispatchIntent {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This sweeper-only fixture supplies exactly the intent fields read by reconciliation.
  return input as unknown as WorkflowReviewDispatchIntent
}

function run(status: 'completed' | 'running'): WorkflowRunRecord {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Reconciliation reads only the run status; no run execution occurs in this fixture.
  return { status } as unknown as WorkflowRunRecord
}

function deps(options: {
  intents: WorkflowReviewDispatchIntent[]
  runStatus?: 'completed' | 'running'
  implement?: (intentId: string) => { replayed: boolean }
  workflowRunId?: string
}) {
  const promote = vi.fn(options.implement ?? (() => ({ replayed: false })))
  return {
    promote,
    outcomes: reconcileCompletedWorkflowReviews({
      kernel: { listWorkflowReviewIntents: () => options.intents },
      authority: { get: () => run(options.runStatus ?? 'completed') },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture tests only replay classification, with promote returning the sole consumed field.
      dispatcher: { promote } as unknown as Pick<WorkflowReviewIntentDispatcher, 'promote'>,
      ...(options.workflowRunId ? { workflowRunId: options.workflowRunId } : {})
    })
  }
}

describe('completed native review reconciliation', () => {
  it('promotes a completed dispatched intent exactly once and reports replay', () => {
    const first = deps({
      intents: [intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run' })]
    })
    expect(first.outcomes).toEqual([{ intentId: 'a', workflowRunId: 'run', status: 'promoted' }])
    const replay = deps({
      intents: [intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run' })],
      implement: () => ({ replayed: true })
    })
    expect(replay.outcomes).toEqual([{ intentId: 'a', workflowRunId: 'run', status: 'replayed' }])
  })

  it('never touches unfinished, undispatched or runless intents', () => {
    const { outcomes, promote } = deps({
      intents: [
        intent({ intentId: 'pending', status: 'pending' }),
        intent({ intentId: 'claimed', status: 'claimed', workflowRunId: 'run' }),
        intent({ intentId: 'uncertain', status: 'uncertain', workflowRunId: 'run' }),
        intent({ intentId: 'runless', status: 'dispatched' })
      ]
    })
    expect(outcomes).toEqual([])
    expect(promote).not.toHaveBeenCalled()
  })

  it('waits for a run that is not completed and never redispatches', () => {
    const { outcomes, promote } = deps({
      intents: [intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run' })],
      runStatus: 'running'
    })
    expect(outcomes).toEqual([])
    expect(promote).not.toHaveBeenCalled()
  })

  it('scopes a settlement observation to one run', () => {
    const { outcomes, promote } = deps({
      intents: [
        intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run-a' }),
        intent({ intentId: 'b', status: 'dispatched', workflowRunId: 'run-b' })
      ],
      workflowRunId: 'run-b'
    })
    expect(outcomes).toEqual([{ intentId: 'b', workflowRunId: 'run-b', status: 'promoted' }])
    expect(promote).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('reports a named evidence rejection without leaking arbitrary text', () => {
    const { outcomes, promote } = deps({
      intents: [intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run' })],
      implement: () => {
        throw new Error('workflow_review_verdict_mismatch')
      }
    })
    expect(outcomes).toEqual([
      {
        intentId: 'a',
        workflowRunId: 'run',
        status: 'rejected',
        error: 'workflow_review_verdict_mismatch'
      }
    ])
    expect(promote).toHaveBeenCalledTimes(1)
  })

  it('redacts a non-protocol failure to a generic code', () => {
    const { outcomes } = deps({
      intents: [intent({ intentId: 'a', status: 'dispatched', workflowRunId: 'run' })],
      implement: () => {
        throw new Error('secret provider transcript 42')
      }
    })
    expect(outcomes[0]?.error).toBe('workflow_review_promotion_reconciliation_failed')
  })

  it('keeps a failing promotion from aborting the remaining intents', () => {
    const { outcomes } = deps({
      intents: [
        intent({ intentId: 'bad', status: 'dispatched', workflowRunId: 'run-1' }),
        intent({ intentId: 'good', status: 'dispatched', workflowRunId: 'run-2' })
      ],
      implement: (intentId) => {
        if (intentId === 'bad') {
          throw new Error('workflow_review_input_receipt_mismatch')
        }
        return { replayed: false }
      }
    })
    expect(outcomes).toEqual([
      {
        intentId: 'bad',
        workflowRunId: 'run-1',
        status: 'rejected',
        error: 'workflow_review_input_receipt_mismatch'
      },
      { intentId: 'good', workflowRunId: 'run-2', status: 'promoted' }
    ])
  })
})
