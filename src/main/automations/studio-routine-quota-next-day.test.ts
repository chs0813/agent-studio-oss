import { expect, it } from 'vitest'
import { hour, monday8, studioAutomationFixture } from './studio-automation-actions.fixture'

it('keeps a quota-paused original ticket but still opens the next scheduled routine', async () => {
  const f = studioAutomationFixture()
  f.state.automations[0]!.rrule = '0 9 * * *'
  const first = await f.tick(monday8 + hour)
  expect(first).toHaveLength(1)
  f.isQuotaPaused.mockReturnValue(true)
  const next = await f.tick(monday8 + 24 * hour + hour)
  expect(next).toHaveLength(1)
  expect(next[0]!.ticketId).not.toBe(first[0]!.ticketId)
  expect(f.tickets[0]!.status).toBe('open')
  expect(f.tickets[0]!.reviewNote).toBeNull()
  await f.tick(monday8 + 24 * hour + hour)
  expect(f.open).toHaveBeenCalledTimes(2)
})
