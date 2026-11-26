// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserTab as BrowserTabState } from '../../../shared/browser-workspace-types'

type MockAppState = { browserTabsByWorktree: Record<string, readonly BrowserTabState[]> }

const mocks = vi.hoisted(() => ({ state: null as MockAppState | null }))

vi.mock('../store', () => ({
  useAppStore: (selector: (state: MockAppState) => unknown) => {
    if (!mocks.state) {
      throw new Error('mock app state not initialized')
    }
    return selector(mocks.state)
  }
}))

// Why: the driver module is the real one — mocking them would leave
// the wiring under test unproven, which is the whole point of this file.
const { setDriverForBrowserPage } = await import('../lib/pane-manager/browser-mobile-driver-state')
const { TerminalWorkbenchContainer } = await import('./TerminalWorkbenchContainer')
const {
  resetBrowserPageHostsForTests,
  setBrowserWorktreeSurfaceVisible,
  useBrowserWorktreeHostVisibility
} = await import('./browser-pane/page-layer/browser-page-hosts')

const PAGE_ID = 'page-1'

function mountWorkbench(isVisible: boolean): HTMLElement {
  mocks.state = {
    browserTabsByWorktree: {
      'wt-1': [{ id: 'tab-1', activePageId: PAGE_ID }] as unknown as readonly BrowserTabState[]
    }
  }
  const { container } = render(
    <TerminalWorkbenchContainer isVisible={isVisible}>
      <span>workbench</span>
    </TerminalWorkbenchContainer>
  )
  const node = container.querySelector('[data-terminal-workbench-container]')
  if (!(node instanceof HTMLElement)) {
    throw new Error('workbench container not rendered')
  }
  return node
}

afterEach(() => {
  cleanup()
  setDriverForBrowserPage(PAGE_ID, { kind: 'idle' })
  mocks.state = null
  resetBrowserPageHostsForTests()
})

describe('TerminalWorkbenchContainer', () => {
  it('keeps the same native conversation and draft when Easel changes only grid placement', () => {
    mocks.state = { browserTabsByWorktree: {} }
    const { container, rerender } = render(
      <TerminalWorkbenchContainer isVisible>
        <textarea defaultValue="original draft" />
      </TerminalWorkbenchContainer>
    )
    const original = container.querySelector('textarea')
    rerender(
      <TerminalWorkbenchContainer isVisible className="col-start-2 row-start-2">
        <textarea defaultValue="replacement" />
      </TerminalWorkbenchContainer>
    )
    expect(container.querySelector('textarea')).toBe(original)
    expect(original?.value).toBe('original draft')
  })
  it('parks with display:none when nothing remote needs the guest painting', () => {
    expect(mountWorkbench(false).className).toContain('hidden')
  })

  it('renders normally on the workspace view', () => {
    const node = mountWorkbench(true)
    expect(node.className).not.toContain('hidden')
    expect(node.className).not.toContain('opacity-0')
    expect(node.hasAttribute('inert')).toBe(false)
  })

  // Why: browser pages live in the app-level page layer, not under the workbench, so the
  // workbench parks with display:none even while a phone drives a page; the page layer parks
  // that page by itself. The workbench only publishes whether its tab groups can host pages.
  it('parks with display:none even while a phone drives one of its pages', () => {
    setDriverForBrowserPage(PAGE_ID, { kind: 'mobile', clientId: 'client-1' })
    const node = mountWorkbench(false)
    expect(node.className).toContain('hidden')
    expect(node.hasAttribute('inert')).toBe(true)
  })

  it('tells the page layer whether its tab groups are on screen', () => {
    setBrowserWorktreeSurfaceVisible('wt-1', true)
    const probe: { groupsVisible?: boolean } = {}
    function Probe(): null {
      probe.groupsVisible = useBrowserWorktreeHostVisibility('wt-1').groupsVisible
      return null
    }
    const { rerender } = render(
      <>
        <TerminalWorkbenchContainer isVisible>
          <span />
        </TerminalWorkbenchContainer>
        <Probe />
      </>
    )
    expect(probe.groupsVisible).toBe(true)
    rerender(
      <>
        <TerminalWorkbenchContainer isVisible={false}>
          <span />
        </TerminalWorkbenchContainer>
        <Probe />
      </>
    )
    expect(probe.groupsVisible).toBe(false)
  })
})
