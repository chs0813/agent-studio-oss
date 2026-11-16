import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { nativeFixture } from './workflow-review-intent-native.fixture'
import { reconcileCompletedWorkflowReviews } from './workflow-review-promotion-reconciliation'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function durablePaths() {
  const directory = mkdtempSync(join(tmpdir(), 'review-promotion-recovery-'))
  directories.push(directory)
  return {
    dbPath: join(directory, 'orchestration.sqlite'),
    kernelPath: join(directory, 'kernel.sqlite')
  }
}

async function completeRound(paths: ReturnType<typeof durablePaths>) {
  const f = nativeFixture(undefined, paths.dbPath, paths.kernelPath)
  f.dispatcher.prepare(f.f.intent)
  const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
  await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
  return { f, workflowRunId }
}

describe('native review promotion recovery', () => {
  it('promotes a completed round when its run settles, without a second provider send', async () => {
    const paths = durablePaths()
    const f = nativeFixture(undefined, paths.dbPath, paths.kernelPath)
    const observed: string[] = []
    f.authority['deps'].onRunSettled = (workflowRunId: string) => {
      observed.push(workflowRunId)
      for (const outcome of reconcileCompletedWorkflowReviews({
        kernel: f.f.kernel,
        authority: f.authority,
        dispatcher: f.dispatcher
      })) {
        if (outcome.status === 'rejected') {
          throw new Error(outcome.error)
        }
      }
    }
    f.dispatcher.prepare(f.f.intent)
    const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
    await vi.waitFor(() =>
      expect(f.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
    )
    expect(observed).toContain(workflowRunId)
    expect(f.provider.sends).toHaveLength(2)
  })

  it('promotes once after a restart without redispatching the run', async () => {
    const paths = durablePaths()
    const first = await completeRound(paths)
    // The process died before the observer ran: durable evidence exists, no contract does.
    expect(first.f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    // Simulate process death: release both handles through their own idempotent close.
    first.f.db.close()
    first.f.f.closeKernel()

    const reopened = nativeFixture(undefined, paths.dbPath, paths.kernelPath)
    const durableRunId = reopened.f.kernel.getWorkflowReviewIntent('intent')!.workflowRunId!
    const outcomes = reconcileCompletedWorkflowReviews({
      kernel: reopened.f.kernel,
      authority: reopened.authority,
      dispatcher: reopened.dispatcher
    })
    expect(outcomes).toEqual([
      { intentId: 'intent', workflowRunId: durableRunId, status: 'promoted' }
    ])
    const contract = reopened.f.kernel.getWorkflowReviewContract('contract')
    expect(contract?.status).toBe('accepted')
    expect(reopened.provider.sends).toHaveLength(0)
    // A later startup observes the durable contract through exact replay, not a second write.
    expect(
      reconcileCompletedWorkflowReviews({
        kernel: reopened.f.kernel,
        authority: reopened.authority,
        dispatcher: reopened.dispatcher
      })
    ).toEqual([
      {
        intentId: 'intent',
        workflowRunId: durableRunId,
        status: 'replayed'
      }
    ])
  })

  it('leaves a completed run with unusable reviewer evidence unpromoted', async () => {
    const paths = durablePaths()
    const f = nativeFixture(undefined, paths.dbPath, paths.kernelPath)
    f.dispatcher.prepare(f.f.intent)
    const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
    await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
    // Drop the reviewer's own transport receipt: the run is genuinely finished, but the
    // exact draft the reviewer consumed is no longer provable from durable state.
    const reviewerTaskId = f.authority.getNodeExecutionIdentity(workflowRunId, 'reviewer')!.taskId
    f.db.db
      .prepare("UPDATE tasks SET result = json_remove(result, '$.inputReceipt') WHERE id = ?")
      .run(reviewerTaskId)
    const outcomes = reconcileCompletedWorkflowReviews({
      kernel: f.f.kernel,
      authority: f.authority,
      dispatcher: f.dispatcher
    })
    expect(outcomes).toEqual([
      {
        intentId: 'intent',
        workflowRunId,
        status: 'rejected',
        error: 'workflow_review_input_receipt_missing'
      }
    ])
    expect(f.provider.sends).toHaveLength(2)
    expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
  })
})
