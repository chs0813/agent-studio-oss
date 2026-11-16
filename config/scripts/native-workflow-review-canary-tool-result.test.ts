import { expect, it } from 'vitest'
import { reviewCanaryToolFailure } from './native-workflow-review-canary-reconciliation'

it('exposes a rejected native Room tool even if the coordinator later claims completion', () => {
  expect(reviewCanaryToolFailure({ success: false, text: 'room_review_grant_denied' })).toBe(
    'room_review_grant_denied'
  )
  expect(reviewCanaryToolFailure({ success: true, text: 'room_review_grant_denied' })).toBeNull()
  expect(reviewCanaryToolFailure({ success: false, text: 'private body /secret/path' })).toBe(
    'canary_room_tool_rejected'
  )
})
