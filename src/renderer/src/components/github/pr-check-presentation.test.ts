import { describe, expect, it } from 'vitest'
import { getCheckStatusLabel } from './pr-check-presentation'

describe('check status labels', () => {
  it.each([
    ['completed', 'success', 'Passed'],
    ['completed', 'failure', 'Failed'],
    ['completed', 'failed', 'Failed'],
    ['completed', 'startup_failure', 'Failed'],
    ['completed', 'stale', 'Failed'],
    ['completed', 'cancelled', 'Cancelled'],
    ['completed', 'timed_out', 'Timed out'],
    ['completed', 'action_required', 'Action required'],
    ['completed', 'skipped', 'Skipped'],
    ['completed', null, 'Neutral'],
    ['queued', 'pending', 'Queued'],
    ['in_progress', null, 'In progress'],
    [null, null, 'Pending'],
    ['future-status', 'future-conclusion', 'Pending']
  ])('labels %s / %s as %s', (status, conclusion, expected) => {
    expect(getCheckStatusLabel({ status, conclusion })).toBe(expected)
  })
})
