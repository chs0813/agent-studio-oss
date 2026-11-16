// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROJECT_FOLDER_REFRESH_MS, useProjectFolderRefresh } from './use-project-folder-refresh'

type Callback = (records: { isIntersecting: boolean }[]) => void
const observers: Callback[] = []

class FakeIntersectionObserver {
  constructor(callback: Callback) {
    observers.push(callback)
  }
  observe(): void {}
  disconnect(): void {}
}

describe('useProjectFolderRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    observers.length = 0
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function mount(refresh: () => void) {
    const ref = { current: document.createElement('div') }
    return renderHook(() => useProjectFolderRefresh(ref, refresh))
  }

  it('reads nothing while hidden, then re-reads on appearing and on a timer while shown', () => {
    const refresh = vi.fn()
    const hook = mount(refresh)
    vi.advanceTimersByTime(PROJECT_FOLDER_REFRESH_MS * 3)
    window.dispatchEvent(new Event('focus'))
    expect(refresh).not.toHaveBeenCalled()

    observers[0]([{ isIntersecting: true }])
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(PROJECT_FOLDER_REFRESH_MS * 2)
    expect(refresh).toHaveBeenCalledTimes(3)
    window.dispatchEvent(new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(4)

    observers[0]([{ isIntersecting: false }])
    vi.advanceTimersByTime(PROJECT_FOLDER_REFRESH_MS * 3)
    expect(refresh).toHaveBeenCalledTimes(4)

    observers[0]([{ isIntersecting: true }])
    hook.unmount()
    vi.advanceTimersByTime(PROJECT_FOLDER_REFRESH_MS * 3)
    expect(refresh).toHaveBeenCalledTimes(5)
  })
})
