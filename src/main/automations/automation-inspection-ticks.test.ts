import { describe, expect, it, vi } from 'vitest'
import { AutomationInspectionTicks } from './automation-inspection-ticks'

describe('automation inspection subscriptions', () => {
  it('runs each consumer on its own interval without owning another timer', () => {
    const ticks = new AutomationInspectionTicks()
    const routine = vi.fn()
    const quota = vi.fn()
    let quotaInterval = 15_000
    ticks.subscribeTick(routine)
    const unsubscribe = ticks.subscribeTick(quota, () => quotaInterval)
    ticks.pulse(0)
    ticks.pulse(15_000)
    quotaInterval = 30_000
    ticks.pulse(30_000)
    ticks.pulse(45_000)
    ticks.pulse(60_000)
    expect(routine).toHaveBeenCalledTimes(2)
    expect(quota).toHaveBeenCalledTimes(4)
    unsubscribe()
    ticks.pulse(90_000)
    expect(quota).toHaveBeenCalledTimes(4)
  })

  it('isolates a failing inspection from other subscribers', () => {
    const ticks = new AutomationInspectionTicks()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const next = vi.fn()
    ticks.subscribeTick(() => {
      throw new Error('broken inspection')
    })
    ticks.subscribeTick(next)
    ticks.pulse(0)
    expect(next).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})
