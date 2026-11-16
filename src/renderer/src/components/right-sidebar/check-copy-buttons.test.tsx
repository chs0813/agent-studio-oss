// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CopyButton } from './checks-panel/comment-controls'
import { CheckJobLogTail } from './check-job-log-tail'

const writeClipboardText = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  writeClipboardText.mockReset().mockResolvedValue(undefined)
  Object.assign(window, { api: { ui: { writeClipboardText } } })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe.each(['comment', 'log'] as const)('%s copy action', (surface) => {
  function renderAction(text: string, onClick = vi.fn()): ReturnType<typeof render> {
    return render(
      <div onClick={onClick}>
        {surface === 'comment' ? <CopyButton text={text} /> : <CheckJobLogTail logTail={text} />}
      </div>
    )
  }

  it('copies without activating its row and resets feedback', async () => {
    const onClick = vi.fn()
    const view = renderAction('log text', onClick)
    const button = view.getByRole('button')
    await act(async () => fireEvent.click(button))
    expect(onClick).not.toHaveBeenCalled()
    expect(writeClipboardText).toHaveBeenCalledWith('log text')
    expect(button.getAttribute('aria-label')).toBe('Copied')
    act(() => vi.advanceTimersByTime(1500))
    expect(button.getAttribute('aria-label')).toMatch(/Copy/)
  })

  it('does not write empty text', async () => {
    const view = renderAction('   ')
    await act(async () => fireEvent.click(view.getByRole('button')))
    expect(writeClipboardText).not.toHaveBeenCalled()
  })

  it('reports a failed write without activating the row', async () => {
    writeClipboardText.mockRejectedValueOnce(new Error('clipboard unavailable'))
    const onClick = vi.fn()
    const view = renderAction('text', onClick)
    await act(async () => fireEvent.click(view.getByRole('button')))
    expect(view.getByRole('button').getAttribute('aria-label')).toBe("Couldn't copy")
    expect(onClick).not.toHaveBeenCalled()
  })

  it('does not schedule feedback after an in-flight write unmounts', async () => {
    let finish!: () => void
    writeClipboardText.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    const view = renderAction('text')
    fireEvent.click(view.getByRole('button'))
    view.unmount()
    await act(async () => finish())
    expect(vi.getTimerCount()).toBe(0)
  })
})
