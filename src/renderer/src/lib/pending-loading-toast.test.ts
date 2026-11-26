import { afterEach, describe, expect, it, vi } from 'vitest'

const sonner = vi.hoisted(() => ({ loading: vi.fn(() => 'toast-1'), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: sonner }))

import { pendingLoadingToast } from './pending-loading-toast'

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('pendingLoadingToast', () => {
  it('never shows a toast for work that finishes quickly', () => {
    vi.useFakeTimers()
    const done = pendingLoadingToast('Loading...')
    vi.advanceTimersByTime(100)
    done()
    vi.advanceTimersByTime(1000)
    expect(sonner.loading).not.toHaveBeenCalled()
  })

  it('dismisses a shown toast again after the pending add so it cannot stay forever', () => {
    vi.useFakeTimers()
    const done = pendingLoadingToast('Loading...')
    vi.advanceTimersByTime(300)
    expect(sonner.loading).toHaveBeenCalledTimes(1)
    done()
    expect(sonner.dismiss).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(0)
    expect(sonner.dismiss).toHaveBeenCalledTimes(2)
    expect(sonner.dismiss).toHaveBeenLastCalledWith('toast-1')
  })
})
