import { reviewCanaryFailurePayload } from './native-workflow-review-canary-support'

/** Existing per-round and Room waits remain bounded; only the full business chain sums them. */
export const REVIEW_CANARY_MAX_REWORK = 2
export const REVIEW_CANARY_ROUND_TIMEOUT_MS = 780_000
export const REVIEW_CANARY_ROOM_REPLY_TIMEOUT_MS = 120_000
// Three allowed rounds, four coordinator replies, READY, context, delivery, and session startup.
export const REVIEW_CANARY_BUSINESS_TIMEOUT_MS =
  (REVIEW_CANARY_MAX_REWORK + 1) * REVIEW_CANARY_ROUND_TIMEOUT_MS +
  (REVIEW_CANARY_MAX_REWORK + 2) * REVIEW_CANARY_ROOM_REPLY_TIMEOUT_MS +
  180_000 +
  60_000 +
  60_000 +
  180_000

export function createReviewCanaryWatchdog(input: {
  businessTask: boolean
  onTimeout: () => void
}) {
  let timedOut = false
  const timer = setTimeout(
    () => {
      timedOut = true
      console.error(JSON.stringify({ status: 'timeout', code: 'canary_total_timeout' }))
      input.onTimeout()
    },
    input.businessTask ? REVIEW_CANARY_BUSINESS_TIMEOUT_MS : 900_000
  )
  return {
    timer,
    reportFailure(failure: Parameters<typeof reviewCanaryFailurePayload>[0]): void {
      console.error(
        JSON.stringify(
          reviewCanaryFailurePayload({
            ...failure,
            error: timedOut ? new Error('canary_total_timeout') : failure.error
          })
        )
      )
    }
  }
}
