import { expect, it, vi } from 'vitest'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'

it('reconciles the same execution after n8n startup crash evidence without retriggering', async () => {
  vi.useFakeTimers()
  const f = reviewAuthorityFixture()
  try {
    const launched = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.listN8nReviewLaunches()[0]
    const original = launch.execution
    expect(original?.executionId).toBe('original-execution')

    f.state.status = 'crashed'
    await vi.advanceTimersByTimeAsync(2000)
    expect(f.authority.get(launched.workflowRunId)?.status).toBe('blocked')
    expect(f.kernel.getN8nReviewLaunch(launch.workflowRunId)?.engineEvidence?.status).toBe(
      'crashed'
    )

    // The pinned engine may resume its original durable Wait after startup recovery.
    f.state.status = 'waiting'
    await vi.advanceTimersByTimeAsync(4000)
    expect(f.authority.get(launched.workflowRunId)?.status).toBe('running')
    expect(f.kernel.getN8nReviewLaunch(launch.workflowRunId)?.engineEvidence?.status).toBe(
      'waiting'
    )
    expect(f.kernel.getN8nReviewLaunch(launch.workflowRunId)?.execution).toEqual(original)
    expect(f.kernel.listN8nReviewLaunches()).toHaveLength(1)
    expect(
      f.request.mock.calls.filter(
        ([url, options]) =>
          new URL(String(url)).pathname.startsWith('/webhook/') && options?.method === 'POST'
      )
    ).toHaveLength(1)

    // A confirmed execution error stays terminal; reconciliation does not turn it into success.
    f.state.status = 'error'
    await vi.advanceTimersByTimeAsync(6000)
    expect(f.authority.get(launched.workflowRunId)?.status).toBe('failed')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    f.close()
    vi.useRealTimers()
  }
})
