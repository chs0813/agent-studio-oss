import { describe, expect, it, vi } from 'vitest'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'

describe('existing n8n observer consumes pending feedback deadlines', () => {
  it('coalesces new evidence while an original execution read is outstanding, then becomes idle', async () => {
    vi.useFakeTimers()
    const f = reviewAuthorityFixture()
    let release = () => {}
    const outstanding = new Promise<void>((resolve) => {
      release = resolve
    })
    const client = f.runtime.connection.client()
    const read = client.getExecutionSnapshot.bind(client)
    const reads = vi.spyOn(client, 'getExecutionSnapshot')
    try {
      await f.dispatcher.dispatch(f.call)
      reads.mockImplementation(async (id) => {
        await outstanding
        return read(id)
      })
      reads.mockClear()
      await vi.advanceTimersByTimeAsync(2000)
      expect(reads).toHaveBeenCalledTimes(1)
      f.authority.observeFeedback()
      f.authority.observeFeedback()
      await vi.advanceTimersByTimeAsync(4000)
      expect(reads).toHaveBeenCalledTimes(1)

      f.state.status = 'error'
      release()
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(6000)
      expect(reads).toHaveBeenCalledTimes(1)
      expect(f.kernel.listN8nReviewLaunches()).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      release()
      await vi.advanceTimersByTimeAsync(0)
      reads.mockRestore()
      f.close()
      vi.useRealTimers()
    }
  })

  it('can restart for newly deferred feedback without creating a workflow and then stops', async () => {
    vi.useFakeTimers()
    let pending = false
    const evidence = vi.fn()
    const f = reviewAuthorityFixture(true, {
      onEvidence: evidence,
      hasPendingFeedback: () => pending
    })
    try {
      await vi.advanceTimersByTimeAsync(2000)
      expect(vi.getTimerCount()).toBe(0)
      pending = true
      f.authority.observeFeedback()
      f.authority.observeFeedback()
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(2000)
      pending = false
      await vi.advanceTimersByTimeAsync(2000)
      const calls = evidence.mock.calls.length
      await vi.advanceTimersByTimeAsync(10000)
      expect(evidence).toHaveBeenCalledTimes(calls)
      expect(f.kernel.listN8nReviewLaunches()).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      f.close()
      vi.useRealTimers()
    }
  })
  it('ticks without relaunch while feedback is pending, then stops and closes', async () => {
    vi.useFakeTimers()
    let pending = true
    const evidence = vi.fn()
    const f = reviewAuthorityFixture(true, {
      onEvidence: evidence,
      hasPendingFeedback: () => pending
    })
    try {
      await vi.advanceTimersByTimeAsync(4000)
      expect(evidence).toHaveBeenCalledTimes(2)
      expect(f.kernel.listN8nReviewLaunches()).toHaveLength(0)
      pending = false
      await vi.advanceTimersByTimeAsync(2000)
      const calls = evidence.mock.calls.length
      await vi.advanceTimersByTimeAsync(10000)
      expect(evidence).toHaveBeenCalledTimes(calls)
      f.authority.close()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      f.close()
      vi.useRealTimers()
    }
  })
})
