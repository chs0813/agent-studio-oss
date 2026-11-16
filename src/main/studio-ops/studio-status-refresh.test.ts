import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  resetStudioStatusFlushForTests,
  scheduleStudioStatusFlush,
  STUDIO_STATUS_REFRESH_MS,
  subscribeStudioStatusFlush
} from './studio-status-refresh'

beforeEach(() => {
  resetStudioStatusFlushForTests()
  vi.useFakeTimers()
})
afterEach(() => {
  resetStudioStatusFlushForTests()
  vi.useRealTimers()
})

it('coalesces a window without moving the deadline', async () => {
  const seen: string[] = []
  subscribeStudioStatusFlush(() => seen.push('flush'))
  scheduleStudioStatusFlush('hooks')
  await vi.advanceTimersByTimeAsync(STUDIO_STATUS_REFRESH_MS - 1)
  scheduleStudioStatusFlush('hooks')
  scheduleStudioStatusFlush({ roomId: 'room-a' })
  expect(seen).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(seen).toEqual(['flush'])
  await vi.advanceTimersByTimeAsync(STUDIO_STATUS_REFRESH_MS)
  expect(seen).toEqual(['flush'])
})

it('flushes the latest state at the original deadline and keeps a change that arrives during refresh', async () => {
  let phase = 'working'
  const seen: string[] = []
  subscribeStudioStatusFlush(() => {
    seen.push(phase)
    if (phase === 'done') {
      phase = 'approval'
      scheduleStudioStatusFlush('hooks')
    }
  })
  scheduleStudioStatusFlush('hooks')
  await vi.advanceTimersByTimeAsync(100)
  phase = 'done'
  scheduleStudioStatusFlush('hooks')
  await vi.advanceTimersByTimeAsync(150)
  expect(seen).toEqual(['done'])
  await vi.advanceTimersByTimeAsync(STUDIO_STATUS_REFRESH_MS)
  expect(seen).toEqual(['done', 'approval'])
})
