import { afterEach, expect, it, vi } from 'vitest'
import { emptyDashboard, dashboardTicket } from '../../shared/studio-ops-dashboard.fixture'
import { StudioDashboardService } from './studio-dashboard-service'
import { projectDashboardTickets } from './studio-ops-dashboard'

afterEach(() => vi.useRealTimers())
it('pushes changed sections only and updates age at one deadline without polling', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-30T23:59:00Z'))
  let invalidate = () => {}
  const close = vi.fn()
  const read = vi.fn(() => ({
    ...emptyDashboard(),
    tickets: projectDashboardTickets({
      tickets: [dashboardTicket()],
      activity: [],
      now: Date.now(),
      staleHours: 24
    })
  }))
  const service = new StudioDashboardService({
    read,
    ready: async () => {},
    subscribe: (changed) => {
      invalidate = changed
      return [close]
    }
  })
  const listener = vi.fn()
  service.subscribe(listener)
  expect((await service.read()).tickets[0].stalled).toBe(false)
  listener.mockClear()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(listener).toHaveBeenCalledOnce()
  expect(Object.keys(listener.mock.calls[0][0].changed)).toEqual(['tickets'])
  expect(listener.mock.calls[0][0].changed.tickets[0].stalled).toBe(true)
  invalidate()
  invalidate()
  await vi.advanceTimersByTimeAsync(250)
  expect(read).toHaveBeenCalledTimes(3)
  expect(listener).toHaveBeenCalledOnce()
  service.close()
  expect(close).toHaveBeenCalledOnce()
})

it('does not push quota when a poll only restamps the update time and reset jitter', async () => {
  vi.useFakeTimers()
  const claude = (usedPercent: number, resetsAt: number, resetDescription: string, at: number) => ({
    provider: 'claude' as const,
    session: { usedPercent, windowMinutes: 300, resetsAt, resetDescription },
    weekly: null,
    updatedAt: at,
    error: null,
    status: 'ok' as const
  })
  let quota = claude(100, 1_793_784_599_973, '5:29 PM', 1)
  let invalidate = () => {}
  const service = new StudioDashboardService({
    read: () => ({ ...emptyDashboard(), quota: { ...emptyDashboard().quota, claude: quota } }),
    ready: async () => {},
    subscribe: (changed) => {
      invalidate = changed
      return []
    }
  })
  const listener = vi.fn()
  service.subscribe(listener)
  await service.read()
  listener.mockClear()
  quota = claude(100, 1_793_784_600_058, '5:30 PM', 2)
  invalidate()
  await vi.advanceTimersByTimeAsync(250)
  expect(listener).not.toHaveBeenCalled()
  quota = claude(42, 1_793_784_600_058, '5:30 PM', 3)
  invalidate()
  await vi.advanceTimersByTimeAsync(250)
  expect(listener).toHaveBeenCalledOnce()
  expect(listener.mock.calls[0][0].changed.quota.claude.session.usedPercent).toBe(42)
  service.close()
})

it('retains the last evidence with an unavailable flag after a source failure', async () => {
  const read = vi.fn(() => emptyDashboard())
  const service = new StudioDashboardService({ read, ready: async () => {}, subscribe: () => [] })
  const first = await service.read()
  read.mockImplementation(() => {
    throw new Error('missing_owner')
  })
  const failed = await service.read()
  expect(failed.running).toEqual(first.running)
  expect(failed.unavailable).toEqual(['snapshot'])
  expect(failed.revision).toBe(first.revision + 1)
  service.close()
})
