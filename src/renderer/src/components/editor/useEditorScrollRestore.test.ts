// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scrollTopCache } from '@/lib/scroll-cache'
import { useEditorScrollPersistence, useEditorScrollRestore } from './useEditorScrollRestore'

afterEach(() => {
  cleanup()
  scrollTopCache.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('editor scroll lifecycle', () => {
  it('keeps a cached position through an empty mount and restores after content is ready', () => {
    const container = document.createElement('div')
    const ref = { current: container }
    scrollTopCache.set('doc', 240)
    const empty = renderHook(() => useEditorScrollPersistence(ref, 'doc'))
    empty.unmount()
    expect(scrollTopCache.get('doc')).toBe(240)
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const view = renderHook(({ content }) => useEditorScrollRestore(ref, 'doc', content), {
      initialProps: { content: '' }
    })
    expect(container.scrollTop).toBe(0)
    Object.defineProperty(container, 'scrollHeight', { value: 800 })
    Object.defineProperty(container, 'clientHeight', { value: 200 })
    view.rerender({ content: 'loaded' })
    expect(container.scrollTop).toBe(240)
    expect(window.cancelAnimationFrame).toHaveBeenCalled()
  })

  it('saves the latest trailing scroll and takes a synchronous snapshot on key change', () => {
    vi.useFakeTimers()
    const container = document.createElement('div')
    const ref = { current: container }
    const view = renderHook(({ key }) => useEditorScrollPersistence(ref, key), {
      initialProps: { key: 'first' }
    })
    container.scrollTop = 40
    act(() => container.dispatchEvent(new Event('scroll')))
    container.scrollTop = 80
    act(() => container.dispatchEvent(new Event('scroll')))
    act(() => vi.advanceTimersByTime(150))
    expect(scrollTopCache.get('first')).toBe(80)
    container.scrollTop = 120
    act(() => container.dispatchEvent(new Event('scroll')))
    view.rerender({ key: 'second' })
    expect(scrollTopCache.get('first')).toBe(120)
    expect(vi.getTimerCount()).toBe(0)
    view.unmount()
  })
})
