import { describe, expect, it, vi } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'
import type { WaitN8nReviewWorkspaceSetup } from './n8n-review-execution-workspace'
import { resumeN8nReviewSetupPreparations } from './n8n-review-setup-recovery'
import { N8nWorkflowReviewAuthority } from './n8n-workflow-review-authority'

async function fixture(wait: WaitN8nReviewWorkspaceSetup) {
  let cwd = process.cwd()
  const resolveExecutionWorkspace = async (workspaceId: string) => ({
    workspaceId,
    cwd,
    executionHostId: 'local'
  })
  const f = reviewTaskFixture({
    waitForExecutionWorkspaceSetup: wait,
    resolveExecutionWorkspace
  })
  cwd = f.agents[0]!.workspacePath!
  const task = await f.tasks.create({
    ...f.taskRequest,
    executorWorkspaceId: 'folder:setup',
    reviewerWorkspaceId: 'folder:setup'
  })
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  const grant = f.kernel.getGrant(intent.n8nTask!.coordinatorGrantId!)!
  const call = {
    ...f.call,
    authorization: {
      ...f.call.authorization,
      roomId: f.room.id,
      grantId: grant.grantId,
      grantVersion: grant.versionHash
    },
    request: {
      contractId: task.contractId,
      round: 0,
      grantId: grant.grantId,
      idempotencyKey: 'setup-test'
    }
  }
  const create = vi.spyOn(f.adapter, 'createSession')
  return { ...f, task, call, create, resolveExecutionWorkspace }
}

describe('setup wait belongs to the original durable review launch', () => {
  it('records the wait before suspension, stops on owner close and resumes under a replacement owner', async () => {
    vi.useFakeTimers()
    let replacement: N8nWorkflowReviewAuthority | undefined
    try {
      let finish: (() => void) | undefined
      const wait = vi
        .fn<WaitN8nReviewWorkspaceSetup>()
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finish = resolve
            })
        )
        .mockResolvedValue(undefined)
      const f = await fixture(wait)
      const dispatch = f.dispatcher.dispatch(f.call)
      const rejected = expect(dispatch).rejects.toThrow('room_review_round_reconcile_required')
      await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce())
      const launch = f.kernel.listN8nReviewLaunches()[0]!
      expect(launch.targets[0]!.sessionCreation?.setupPending).toBe(true)
      f.authority.close()
      finish!()
      await rejected
      expect(f.create).not.toHaveBeenCalled()
      expect(
        f.kernel.getN8nReviewLaunch(launch.workflowRunId)!.targets[0]!.sessionCreation?.setupPending
      ).toBe(true)
      replacement = new N8nWorkflowReviewAuthority({
        kernel: f.kernel,
        agents: f.agentSource,
        adapters: f.adapters,
        queue: {
          findManagedRequest: f.findManagedRequest,
          findManagedRequestAttempt: f.findManagedRequestAttempt
        },
        resolveExecutionWorkspace: f.resolveExecutionWorkspace,
        waitForExecutionWorkspaceSetup: wait,
        now: () => new Date(f.now)
      })
      replacement.attachRuntime(f.runtime)
      await vi.advanceTimersByTimeAsync(2000)
      expect(f.kernel.getN8nReviewLaunch(launch.workflowRunId)!.engineWorkflow).toBeTruthy()
      expect(f.create).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(4000)
      expect(f.create).toHaveBeenCalledTimes(2)
    } finally {
      replacement?.close()
      vi.useRealTimers()
    }
  })
  it('creates the task immediately, journals waiting before provider effects and continues in the background', async () => {
    vi.useFakeTimers()
    try {
      const wait = vi
        .fn<WaitN8nReviewWorkspaceSetup>()
        .mockRejectedValueOnce(new Error('worktree_setup_pending'))
        .mockResolvedValue(undefined)
      const f = await fixture(wait)
      expect(wait).not.toHaveBeenCalled()
      await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
        'room_review_round_reconcile_required'
      )
      const launch = f.kernel.listN8nReviewLaunches()[0]!
      expect(launch.targets[0]!.sessionCreation).toMatchObject({
        state: 'pending',
        setupPending: true
      })
      expect(f.create).not.toHaveBeenCalled()
      expect(launch.engineWorkflow).toBeUndefined()
      await vi.advanceTimersByTimeAsync(2000)
      const resumed = f.kernel.getN8nReviewLaunch(launch.workflowRunId)!
      expect(resumed.targets.every((target) => target.sessionCreation?.state === 'ready')).toBe(
        true
      )
      expect(resumed.engineWorkflow).toBeTruthy()
      expect(f.create).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
  it('does not keep retrying setup that becomes unverifiable', async () => {
    const wait = vi
      .fn<WaitN8nReviewWorkspaceSetup>()
      .mockRejectedValueOnce(new Error('worktree_setup_pending'))
      .mockRejectedValue(new Error('worktree_setup_unverifiable'))
    const f = await fixture(wait)
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow(
      'room_review_round_reconcile_required'
    )
    await expect(
      resumeN8nReviewSetupPreparations(f.kernel, (id, current) =>
        f.authority.resumePreparation(id, current)
      )
    ).resolves.toBe(false)
    expect(f.kernel.listN8nReviewLaunches()[0]!.targets[0]!.sessionCreation?.setupPending).toBe(
      false
    )
    expect(f.create).not.toHaveBeenCalled()
    expect(wait).toHaveBeenCalledTimes(2)
    await resumeN8nReviewSetupPreparations(f.kernel, (id, current) =>
      f.authority.resumePreparation(id, current)
    )
    expect(wait).toHaveBeenCalledTimes(2)
  })
})
