import { expect, it, vi } from 'vitest'
import { markN8nReviewLaunchesInterruptedBeforeStart } from './n8n-review-setup-recovery'
import { N8nReviewLaunchSchema } from './n8n-review-launch-types'
import { ticketMemberTaskFixture as fixture } from './n8n-ticket-member-task.fixture'

async function pendingLaunch() {
  const f = fixture()
  const task = await f.tasks.createFromTicket(f.taskInput, f.host)
  const intent = f.kernel.getWorkflowReviewIntentByContractRound(task.contractId, 0)!
  const {
    engineCreationRequestedAt: _creation,
    engineWorkflow: _workflow,
    triggerRequestedAt: _trigger,
    execution: _execution,
    engineEvidence: _evidence,
    observedAt: _observed,
    ...launch
  } = f.kernel.getN8nReviewLaunch(intent.workflowRunId!)!
  const unstarted = {
    ...launch,
    targets: launch.targets.map((target) =>
      target.sessionCreation
        ? {
            ...target,
            binding: target.sessionCreation.sourceBinding,
            sessionCreation: {
              creationId: target.sessionCreation.creationId,
              state: 'pending' as const,
              sourceBinding: target.sessionCreation.sourceBinding
            }
          }
        : target
    )
  }
  return { intent, launch: unstarted }
}

it('marks only launches that provably never started before this process', async () => {
  const { intent, launch } = await pendingLaunch()
  const put = vi.fn()
  const kernel = (launches: (typeof launch)[]) => ({
    listN8nReviewLaunches: () => launches,
    getWorkflowReviewIntent: () => intent,
    putN8nReviewLaunch: put
  })
  const later = '2999-01-01T00:00:00.000Z'
  expect(markN8nReviewLaunchesInterruptedBeforeStart(kernel([launch]), later, later)).toBe(true)
  expect(put).toHaveBeenCalledWith(expect.objectContaining({ interruptedBeforeStartAt: later }))
  expect(N8nReviewLaunchSchema.safeParse(put.mock.calls[0]?.[0]).error?.issues).toBeUndefined()
  put.mockClear()
  const started = { ...launch, engineCreationRequestedAt: launch.createdAt }
  const creating = {
    ...launch,
    targets: launch.targets.map((target) => ({
      ...target,
      sessionCreation: target.sessionCreation && {
        ...target.sessionCreation,
        state: 'creating' as const
      }
    }))
  }
  expect(
    markN8nReviewLaunchesInterruptedBeforeStart(kernel([started, creating]), later, later)
  ).toBe(false)
  // Launches created by this process may still be mid-preparation.
  expect(
    markN8nReviewLaunchesInterruptedBeforeStart(kernel([launch]), launch.createdAt, later)
  ).toBe(false)
  expect(put).not.toHaveBeenCalled()
})

it('reads a marked launch as failed with a re-dispatchable cause, not queued', async () => {
  const f = fixture()
  const { launch } = await pendingLaunch()
  const runId = 'interrupted-run'
  f.kernel.putN8nReviewLaunch({
    ...launch,
    workflowRunId: runId,
    intentId: 'interrupted-intent',
    interruptedBeforeStartAt: launch.createdAt
  })
  const run = f.authority.get(runId)
  expect(run?.status).toBe('failed')
  expect(run?.nodes[0]?.failureReason).toBe('native_task_not_started')
  expect(() =>
    f.kernel.putN8nReviewLaunch({
      ...f.kernel.getN8nReviewLaunch(runId)!,
      engineCreationRequestedAt: launch.createdAt
    })
  ).toThrow('n8n_review_launch_conflict')
})
