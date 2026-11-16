// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatFileLinkContext } from './native-chat-file-link'
import {
  nativeChatFileLinkCopyText,
  replaceNativeChatFileLinkLabels,
  useNativeChatFilePathCopy
} from './native-chat-file-path-copy'

const context: NativeChatFileLinkContext = {
  worktreeId: 'wt-1',
  worktreePath: '/repo/worktree',
  runtimeEnvironmentId: null
}

afterEach(cleanup)

describe('nativeChatFileLinkCopyText', () => {
  it('resolves relative file links against the workspace with the line', () => {
    expect(nativeChatFileLinkCopyText('src/App.tsx#L42', context)).toBe(
      '/repo/worktree/src/App.tsx:42'
    )
  })

  it('keeps absolute links without a workspace and ignores web links', () => {
    expect(nativeChatFileLinkCopyText('/abs/notes.md', null)).toBe('/abs/notes.md')
    expect(nativeChatFileLinkCopyText('docs/guide.md', null)).toBeNull()
    expect(nativeChatFileLinkCopyText('https://example.com/a', context)).toBeNull()
  })
})

describe('replaceNativeChatFileLinkLabels', () => {
  it('swaps file-link labels for full paths and leaves web links alone', () => {
    const container = document.createElement('div')
    container.innerHTML =
      'See <a href="src/App.tsx#L42">App.tsx</a> and <a href="https://example.com">site</a>'
    const replaced = replaceNativeChatFileLinkLabels(container, (href) =>
      nativeChatFileLinkCopyText(href, context)
    )
    expect(replaced).toBe(true)
    expect(container.textContent).toBe('See /repo/worktree/src/App.tsx:42 and site')
  })

  it('reports no change when the selection has no file links', () => {
    const container = document.createElement('div')
    container.innerHTML = 'plain <a href="https://example.com">site</a>'
    expect(replaceNativeChatFileLinkLabels(container, () => null)).toBe(false)
  })
})

function Transcript() {
  const onCopy = useNativeChatFilePathCopy(context)
  return (
    <div onCopyCapture={onCopy}>
      <a href="src/App.tsx#L42">App.tsx</a>
    </div>
  )
}

describe('useNativeChatFilePathCopy', () => {
  it('writes the full path when the selection sits inside one file link', () => {
    const { container } = render(<Transcript />)
    const label = container.querySelector('a')!.firstChild!
    const range = document.createRange()
    range.setStart(label, 0)
    range.setEnd(label, 3)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    const written: Record<string, string> = {}
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (type: string, value: string) => (written[type] = value) }
    })
    container.querySelector('a')!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(written['text/plain']).toBe('/repo/worktree/src/App.tsx:42')
  })
})
