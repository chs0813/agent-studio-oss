import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nativeFixture } from '../../src/main/workflow/workflow-review-intent-native.fixture'
import { reviewCanaryEvidenceObserver } from './native-workflow-review-canary-reconciliation'

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  fixture.db.close()
  fixture.f.closeKernel()
})

function observer() {
  const onError = vi.fn()
  return {
    onError,
    observe: reviewCanaryEvidenceObserver({
      kernel: fixture.f.kernel,
      getAuthority: () => fixture.authority,
      getDispatcher: () => fixture.dispatcher,
      onError
    })
  }
}

it('ignores incomplete startup and pending intents without dispatching provider turns', () => {
  const callback = observer()
  fixture.dispatcher.prepare(fixture.f.intent)
  callback.observe()
  reviewCanaryEvidenceObserver({
    kernel: fixture.f.kernel,
    getAuthority: () => undefined,
    getDispatcher: () => fixture.dispatcher,
    onError: callback.onError
  })()
  expect(fixture.provider.sends).toHaveLength(0)
  expect(callback.onError).not.toHaveBeenCalled()
})

it('promotes completed native evidence and reports a stable promotion rejection', async () => {
  fixture.dispatcher.prepare(fixture.f.intent)
  const dispatched = await fixture.dispatcher.dispatch(fixture.f.call)
  await vi.waitFor(() =>
    expect(fixture.authority.get(dispatched.workflowRunId)?.status).toBe('completed')
  )
  const callback = observer()
  const promote = vi.spyOn(fixture.dispatcher, 'promote').mockImplementationOnce(() => {
    throw new Error('workflow_review_verdict_mismatch')
  })
  callback.observe(dispatched.workflowRunId)
  expect(callback.onError).toHaveBeenCalledWith('workflow_review_verdict_mismatch')
  promote.mockRestore()
  callback.observe()
  expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
  expect(fixture.provider.sends).toHaveLength(2)
})

it('reports a failed durable read without leaking exception bodies', () => {
  const callback = observer()
  vi.spyOn(fixture.f.kernel, 'listWorkflowReviewIntents').mockImplementationOnce(() => {
    throw new Error('secret exception body')
  })
  callback.observe()
  expect(callback.onError).toHaveBeenCalledWith('workflow_review_promotion_unavailable')
})
