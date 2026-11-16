import { describe, expect, it, vi } from 'vitest'
import { handleGitHubPRReviewerKeyDown } from './github-pr-reviewer-candidate-filter'

describe('reviewer keyboard actions', () => {
  function input(rowCount = 1) {
    return {
      rowCount,
      setActiveIndex: vi.fn<(update: (current: number) => number) => void>(),
      submit: vi.fn(),
      close: vi.fn()
    }
  }

  it.each(['ArrowDown', 'ArrowUp'])('wraps %s within the available rows', (key) => {
    const model = input(2)
    const preventDefault = vi.fn()
    handleGitHubPRReviewerKeyDown({ key, preventDefault }, model)
    const update = model.setActiveIndex.mock.calls[0]?.[0]
    expect(update?.(key === 'ArrowDown' ? 1 : 0)).toBe(key === 'ArrowDown' ? 0 : 1)
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('delegates Enter to the surface submit action', () => {
    const model = input()
    handleGitHubPRReviewerKeyDown({ key: 'Enter', preventDefault: vi.fn() }, model)
    expect(model.submit).toHaveBeenCalledOnce()
  })

  it('closes on Escape and leaves ordinary typing and empty-list arrows alone', () => {
    const model = input(0)
    const preventDefault = vi.fn()
    for (const key of ['ArrowDown', 'ArrowUp', 'a']) {
      handleGitHubPRReviewerKeyDown({ key, preventDefault }, model)
    }
    expect(preventDefault).not.toHaveBeenCalled()
    expect(model.setActiveIndex).not.toHaveBeenCalled()
    handleGitHubPRReviewerKeyDown({ key: 'Escape', preventDefault }, model)
    expect(model.close).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
  })
})
