import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createReviewCanaryWatchdog,
  REVIEW_CANARY_BUSINESS_TIMEOUT_MS
} from './native-workflow-review-canary-watchdog'

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('allows a completed first round and a live revision to use their existing separate waits', () => {
  vi.useFakeTimers()
  const closeRuntime = vi.fn()
  const watchdog = createReviewCanaryWatchdog({ businessTask: true, onTimeout: closeRuntime })
  vi.advanceTimersByTime(750_000) // First review completes inside its 780s round wait.
  vi.advanceTimersByTime(600_000) // Revision still progressing inside the next round wait.
  expect(closeRuntime).not.toHaveBeenCalled()
  clearTimeout(watchdog.timer)
  vi.advanceTimersByTime(REVIEW_CANARY_BUSINESS_TIMEOUT_MS)
  expect(closeRuntime).not.toHaveBeenCalled()
})

it('still closes a stalled business chain at its total limit', () => {
  vi.useFakeTimers()
  const closeRuntime = vi.fn()
  createReviewCanaryWatchdog({ businessTask: true, onTimeout: closeRuntime })
  vi.advanceTimersByTime(REVIEW_CANARY_BUSINESS_TIMEOUT_MS)
  expect(closeRuntime).toHaveBeenCalledOnce()
})

it('preserves the compact canary 15 minute watchdog', () => {
  vi.useFakeTimers()
  const closeRuntime = vi.fn()
  createReviewCanaryWatchdog({ businessTask: false, onTimeout: closeRuntime })
  vi.advanceTimersByTime(900_000)
  expect(closeRuntime).toHaveBeenCalledOnce()
})

it('reports the watchdog cause instead of a subsequent closed queue error', () => {
  vi.useFakeTimers()
  const watchdog = createReviewCanaryWatchdog({ businessTask: true, onTimeout: vi.fn() })
  const failure = {
    error: new Error('native_chat_queue_closed'),
    promotionError: null,
    dispatchDeliveryStatus: 'completed',
    toolCalls: []
  }
  watchdog.reportFailure(failure)
  expect(console.error).toHaveBeenLastCalledWith(
    expect.stringContaining('native_chat_queue_closed')
  )
  vi.advanceTimersByTime(REVIEW_CANARY_BUSINESS_TIMEOUT_MS)
  watchdog.reportFailure(failure)
  expect(console.error).toHaveBeenLastCalledWith(expect.stringContaining('canary_total_timeout'))
})
