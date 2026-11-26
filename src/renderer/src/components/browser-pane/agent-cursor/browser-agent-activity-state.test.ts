// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { BrowserAgentCursorEvent } from '../../../../../shared/browser-agent-activity-contract'
import {
  attachBrowserAgentCursorSink,
  setBrowserAgentPageActive,
  setBrowserPageUserControlled,
  showBrowserAgentCursor,
  useBrowserPageUserControlled,
  useLastBrowserAgentPageId
} from './browser-agent-activity-state'

function cursor(pageId: string): BrowserAgentCursorEvent {
  return {
    browserPageId: pageId,
    sequence: 1,
    x: 1,
    y: 2,
    viewportWidth: 10,
    viewportHeight: 10,
    press: false,
    awaitsArrival: true
  }
}

describe('browser agent activity mirror', () => {
  it('records the last page a chat drove', () => {
    setBrowserAgentPageActive('page-sess', true, 'wt', undefined, 'sess-activity')
    const { result } = renderHook(() => useLastBrowserAgentPageId('wt', 'sess-activity'))
    expect(result.current).toBe('page-sess')
  })

  it('reports arrival only when a mounted page takes the cursor', () => {
    const event = cursor('page-unmounted')
    expect(showBrowserAgentCursor(event)).toBe(false)
    let shown = false
    const detach = attachBrowserAgentCursorSink('page-mounted', {
      show: () => {
        shown = true
        return true
      },
      setActive: () => {}
    })
    expect(showBrowserAgentCursor(cursor('page-mounted'))).toBe(true)
    expect(shown).toBe(true)
    detach()
    expect(showBrowserAgentCursor(cursor('page-mounted'))).toBe(false)
  })
})

describe('user control mirror', () => {
  it('dims the agent layer while the user holds the page and relights it on hand-back', () => {
    const lit: boolean[] = []
    const detach = attachBrowserAgentCursorSink('page-held', {
      show: () => true,
      setActive: (active) => lit.push(active)
    })
    setBrowserAgentPageActive('page-held', true, 'wt')
    const { result } = renderHook(() => useBrowserPageUserControlled('page-held'))
    act(() => setBrowserPageUserControlled('page-held', true))
    expect(result.current).toBe(true)
    expect(showBrowserAgentCursor(cursor('page-held'))).toBe(false)
    act(() => setBrowserPageUserControlled('page-held', false))
    expect(result.current).toBe(false)
    expect(lit).toEqual([false, true, false, true])
    detach()
    setBrowserAgentPageActive('page-held', false, 'wt')
  })
})
