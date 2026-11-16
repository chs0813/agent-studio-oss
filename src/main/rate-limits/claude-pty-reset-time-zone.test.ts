import { afterEach, expect, it, vi } from 'vitest'
import { extractClaudePtyResetMetadata } from './claude-pty-reset-parser'

afterEach(() => vi.useRealTimers())

it.each([
  ['2026-10-30T18:00:00Z', '11:59pm (UTC)', '2026-10-30T23:59:00Z'],
  ['2026-10-30T23:59:30Z', '11:59pm (UTC)', '2026-10-31T23:59:00Z'],
  ['2026-10-30T18:00:00Z', '23:59 (Asia/Taipei)', '2026-10-31T15:59:00Z'],
  ['2026-11-01T04:00:00Z', '3am (America/New_York)', '2026-11-01T08:00:00Z']
])('resolves reset time in its declared zone: %s %s', (now, clock, expected) => {
  vi.useFakeTimers().setSystemTime(new Date(now))
  const result = extractClaudePtyResetMetadata(
    [`You've hit your limit · resets ${clock}`],
    () => true,
    () => false
  )
  expect(result.resetsAt).toBe(Date.parse(expected))
})
