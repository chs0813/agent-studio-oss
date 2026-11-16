// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GitHubWorkItem } from '../../../../shared/github/work-item-types'
import { useWorkItemPointerEventsRecovery } from './use-work-item-pointer-events-recovery'

const item: GitHubWorkItem = {
  id: 'pr',
  type: 'pr',
  number: 1,
  title: 'Review',
  state: 'open',
  url: '',
  labels: [],
  updatedAt: '',
  author: null,
  repoId: 'repo'
}

afterEach(() => {
  cleanup()
  document.body.style.pointerEvents = ''
  vi.restoreAllMocks()
})

describe('work item pointer recovery', () => {
  it('only runs for an open item, bounds retries, and cancels when the surface closes', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const initialProps: { workItem: GitHubWorkItem | null } = { workItem: null }
    const view = renderHook(({ workItem }) => useWorkItemPointerEventsRecovery(workItem), {
      initialProps
    })
    expect(frames).toHaveLength(0)
    document.body.style.pointerEvents = 'none'
    view.rerender({ workItem: item })
    expect(document.body.style.pointerEvents).toBe('')
    for (let index = 0; index < 5; index += 1) {
      act(() => frames[index]?.(index))
    }
    expect(frames).toHaveLength(5)
    view.rerender({ workItem: { ...item, id: 'next' } })
    const pending = frames.at(-1)
    view.rerender({ workItem: null })
    expect(window.cancelAnimationFrame).toHaveBeenCalled()
    document.body.style.pointerEvents = 'none'
    act(() => pending?.(0))
    expect(document.body.style.pointerEvents).toBe('none')
  })
})
