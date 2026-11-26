// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserTab as BrowserTabState } from '../../../../../shared/browser-workspace-types'
import type { Tab, TabGroup } from '../../../../../shared/tab-types'

type MockAppState = {
  browserTabsByWorktree: Record<string, readonly BrowserTabState[]>
  unifiedTabsByWorktree: Record<string, readonly Tab[]>
  groupsByWorktree: Record<string, readonly TabGroup[]>
  activeGroupIdByWorktree: Record<string, string>
  focusGroup: (worktreeId: string, groupId: string) => void
}

const mocks = vi.hoisted(() => ({
  state: null as MockAppState | null,
  automationVisiblePageIds: new Set<string>(),
  mobileDrivenPageIds: new Set<string>(),
  remotelyViewedPageIds: new Set<string>(),
  focusGroup: vi.fn()
}))

vi.mock('../../../store', () => ({
  useAppStore: (selector: (state: MockAppState) => unknown) => {
    if (!mocks.state) {
      throw new Error('mock app state not initialized')
    }
    return selector(mocks.state)
  }
}))

vi.mock('../host-guest/browser-automation-visibility', () => ({
  useBrowserAutomationVisibilityForAny: (pageIds: readonly string[]) =>
    pageIds.some((pageId) => mocks.automationVisiblePageIds.has(pageId))
}))

vi.mock('@/lib/pane-manager/browser-mobile-driver-state', () => ({
  useBrowserMobileDriverForAny: (pageIds: readonly string[]) =>
    pageIds.some((pageId) => mocks.mobileDrivenPageIds.has(pageId))
}))

vi.mock('@/lib/pane-manager/browser-remote-viewer-state', () => ({
  useBrowserRemoteViewerForAny: (pageIds: readonly string[]) =>
    pageIds.some((pageId) => mocks.remotelyViewedPageIds.has(pageId))
}))

vi.mock('./browser-workspace-pane', () => ({
  default: ({
    browserTab,
    isActive,
    chromeShortcutScope
  }: {
    browserTab: BrowserTabState
    isActive: boolean
    chromeShortcutScope?: string
  }) => (
    <span
      data-browser-pane-id={browserTab.id}
      data-browser-pane-active={isActive ? 'true' : 'false'}
      data-browser-find-shortcut-scope={chromeShortcutScope}
    />
  )
}))

import {
  applyClientHostedBrowserRows,
  clearClientHostedBrowserRowSelection,
  selectClientHostedBrowserRow
} from '@/lib/pane-manager/client-hosted-browser-row-state'
import BrowserPaneOverlayLayer from './BrowserPaneOverlayLayer'
import {
  resetBrowserPageHostsForTests,
  setBrowserPageHostClaim,
  setBrowserWorkbenchVisible,
  setBrowserWorktreeSurfaceVisible
} from '../page-layer/browser-page-hosts'

// The worktree surface publishes its visibility; the page layer only reads it.
function showWorktree(worktreeId: string, visible: boolean): void {
  act(() => setBrowserWorktreeSurfaceVisible(worktreeId, visible))
}

function Layer({ visible }: { visible: boolean }): React.JSX.Element {
  setBrowserWorktreeSurfaceVisible('wt-1', visible)
  return <BrowserPaneOverlayLayer worktreeId="wt-1" />
}

const HOST_ROW = {
  browserPageId: 'page-hosted',
  worktreeId: 'wt-1',
  url: 'https://example.test/hosted',
  title: 'Hosted',
  loading: false,
  browserHostClientId: 'host-a',
  hostDeviceName: 'Studio',
  hostAbsent: false
}

describe('BrowserPaneOverlayLayer', () => {
  beforeEach(() => {
    mocks.automationVisiblePageIds.clear()
    mocks.mobileDrivenPageIds.clear()
    mocks.remotelyViewedPageIds.clear()
    mocks.focusGroup.mockClear()
    mocks.state = createState()
    resetBrowserPageHostsForTests()
  })

  afterEach(() => {
    cleanup()
    // The row store is module-level, so a leftover row would render an extra pane in every
    // sibling test.
    clearClientHostedBrowserRowSelection()
    applyClientHostedBrowserRows({ worktreeId: 'wt-1', rows: [] })
  })

  it('mounts no pane until the worktree is shown, and drops them again when it hides', () => {
    showWorktree('wt-1', false)
    const view = render(<BrowserPaneOverlayLayer worktreeId="wt-1" />)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(0)
    expect(view.container.querySelectorAll('[data-browser-overlay-tab-id]')).toHaveLength(2)

    showWorktree('wt-1', true)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(1)

    showWorktree('wt-1', false)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(0)
  })

  it('defers inactive browser panes while retaining their viewport slots', () => {
    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain('data-browser-pane-id="browser-a"')
    expect(markup).toContain('data-browser-pane-active="true"')
    expect(markup).not.toContain('data-browser-pane-id="browser-b"')
    expect(markup).toContain('data-browser-overlay-tab-id="browser-b"')
  })

  it('marks the active browser pane focused when its own group holds focus', () => {
    const markup = renderOverlay({ isWorktreeActive: true })

    // browser-a is the active tab of group-1, and group-1 is the focused split.
    expect(markup).toContain(
      'data-browser-pane-id="browser-a" data-browser-pane-active="true" data-browser-find-shortcut-scope="focused"'
    )
  })

  it('restores 200 tabs on demand and preserves viewport roots across parking and selection', () => {
    const browsers = Array.from({ length: 200 }, (_, index) =>
      createBrowserTab(`browser-${index}`, [`page-${index}`])
    )
    const tabs = browsers.map((browser, index) =>
      createUnifiedBrowserTab(`tab-${index}`, browser.id, index)
    )
    mocks.state!.browserTabsByWorktree['wt-1'] = browsers
    mocks.state!.unifiedTabsByWorktree['wt-1'] = tabs
    const group = mocks.state!.groupsByWorktree['wt-1'][0]
    mocks.state!.groupsByWorktree['wt-1'] = [
      { ...group, activeTabId: tabs[0].id, tabOrder: tabs.map((tab) => tab.id) }
    ]
    showWorktree('wt-1', true)
    const view = render(<BrowserPaneOverlayLayer worktreeId="wt-1" />)
    const slot = view.container.querySelector('[data-browser-overlay-tab-id="browser-0"]')!
    const viewport = slot.firstElementChild
    const pane = slot.querySelector('[data-browser-pane-id]')
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(1)
    expect(view.container.querySelectorAll('[data-browser-overlay-tab-id]')).toHaveLength(200)

    showWorktree('wt-1', false)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(0)
    expect(pane!.isConnected).toBe(false)
    expect((slot as HTMLElement).style.display).toBe('none')
    showWorktree('wt-1', true)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(1)
    expect(slot.querySelector('[data-browser-pane-id]')).not.toBe(pane)
    showWorktree('wt-1', false)
    mocks.state!.groupsByWorktree['wt-1'] = [{ ...group, activeTabId: tabs[199].id }]
    showWorktree('wt-1', true)
    view.rerender(<BrowserPaneOverlayLayer worktreeId="wt-1" />)
    expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(1)
    expect(view.container.querySelector('[data-browser-pane-id="browser-199"]')).not.toBeNull()
    expect(slot.firstElementChild).toBe(viewport)
    expect(viewport!.isConnected).toBe(true)
  })

  it('retains zero unclaimed hidden panes after visiting 50 worktrees with 20 tabs each', () => {
    const worktreeIds = Array.from({ length: 50 }, (_, index) => `wt-scale-${index}`)
    for (const worktreeId of worktreeIds) {
      const browsers = Array.from({ length: 20 }, (_, index) => ({
        ...createBrowserTab(`${worktreeId}-browser-${index}`, [`${worktreeId}-page-${index}`]),
        worktreeId
      }))
      const tabs = browsers.map((browser, index) => ({
        ...createUnifiedBrowserTab(`${worktreeId}-tab-${index}`, browser.id, index),
        worktreeId,
        groupId: `${worktreeId}-group-${index}`
      }))
      mocks.state!.browserTabsByWorktree[worktreeId] = browsers
      mocks.state!.unifiedTabsByWorktree[worktreeId] = tabs
      mocks.state!.groupsByWorktree[worktreeId] = tabs.map((tab) => ({
        id: tab.groupId,
        worktreeId,
        activeTabId: tab.id,
        tabOrder: [tab.id]
      }))
    }
    const view = render(
      <>
        {worktreeIds.map((worktreeId) => (
          <BrowserPaneOverlayLayer key={worktreeId} worktreeId={worktreeId} />
        ))}
      </>
    )
    for (const worktreeId of worktreeIds) {
      showWorktree(worktreeId, true)
      expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(20)
      showWorktree(worktreeId, false)
      expect(view.container.querySelectorAll('[data-browser-pane-id]')).toHaveLength(0)
    }
    expect(view.container.querySelectorAll('[data-browser-overlay-tab-id]')).toHaveLength(1000)
  })

  it('keeps an active browser pane unfocused when another split holds focus (#11348)', () => {
    mocks.state = createState()
    mocks.state.groupsByWorktree = {
      'wt-1': [
        ...mocks.state.groupsByWorktree['wt-1'],
        {
          id: 'group-2',
          worktreeId: 'wt-1',
          activeTabId: null,
          tabOrder: []
        }
      ]
    }
    mocks.state.activeGroupIdByWorktree = { 'wt-1': 'group-2' }

    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain(
      'data-browser-pane-id="browser-a" data-browser-pane-active="true" data-browser-find-shortcut-scope="inactive"'
    )
  })

  it('limits Find to the owning target while focused-group state is unavailable', () => {
    mocks.state = createState()
    mocks.state.activeGroupIdByWorktree = {}

    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain(
      'data-browser-pane-id="browser-a" data-browser-pane-active="true" data-browser-find-shortcut-scope="owned-target"'
    )
  })

  it('limits Find to the owning target when the focused-group ID is stale', () => {
    mocks.state = createState()
    mocks.state.activeGroupIdByWorktree = { 'wt-1': 'removed-group' }

    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain(
      'data-browser-pane-id="browser-a" data-browser-pane-active="true" data-browser-find-shortcut-scope="owned-target"'
    )
  })

  it('keeps Find ownership with group identities after split order changes', () => {
    mocks.state = createState()
    const [tabA, tabB] = mocks.state.unifiedTabsByWorktree['wt-1']
    const [groupA] = mocks.state.groupsByWorktree['wt-1']
    mocks.state.unifiedTabsByWorktree = {
      'wt-1': [{ ...tabB, groupId: 'group-2' }, tabA]
    }
    mocks.state.groupsByWorktree = {
      'wt-1': [
        {
          id: 'group-2',
          worktreeId: 'wt-1',
          activeTabId: tabB.id,
          tabOrder: [tabB.id]
        },
        { ...groupA, tabOrder: [tabA.id] }
      ]
    }

    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain(
      'data-browser-pane-id="browser-a" data-browser-pane-active="true" data-browser-find-shortcut-scope="focused"'
    )
    expect(markup).toContain(
      'data-browser-pane-id="browser-b" data-browser-pane-active="true" data-browser-find-shortcut-scope="inactive"'
    )
  })

  it('marks automation-visible inactive browser panes paintable without remounting them', () => {
    mocks.automationVisiblePageIds.add('page-b')

    const markup = renderOverlay({ isWorktreeActive: true })

    expect(markup).toContain('data-browser-pane-id="browser-a"')
    expect(markup).toContain('data-browser-pane-id="browser-b"')
    expect(markup).toContain('data-browser-pane-active="false"')
  })

  it('parks browser panes when their worktree is hidden', () => {
    const markup = renderOverlay({ isWorktreeActive: false })

    expect(markup).not.toContain('data-browser-pane-id="browser-a"')
    expect(markup).not.toContain('data-browser-pane-id="browser-b"')
  })

  it('keeps an automation-visible hidden browser pane mounted', () => {
    mocks.automationVisiblePageIds.add('page-b')

    const markup = renderOverlay({ isWorktreeActive: false })

    expect(markup).not.toContain('data-browser-pane-id="browser-a"')
    expect(markup).toContain('data-browser-pane-id="browser-b"')
    expect(markup).toContain('data-browser-pane-active="false"')
  })

  it('keeps a mobile-controlled hidden browser pane mounted', () => {
    mocks.mobileDrivenPageIds.add('page-b')

    const markup = renderOverlay({ isWorktreeActive: false })

    expect(markup).not.toContain('data-browser-pane-id="browser-a"')
    expect(markup).toContain('data-browser-pane-id="browser-b"')
    expect(markup).toContain('data-browser-pane-active="false"')
  })

  it('keeps a remotely viewed hidden browser pane mounted', () => {
    mocks.remotelyViewedPageIds.add('page-b')

    const markup = renderOverlay({ isWorktreeActive: false })

    expect(markup).not.toContain('data-browser-pane-id="browser-a"')
    expect(markup).toContain('data-browser-pane-id="browser-b"')
    expect(markup).toContain('data-browser-pane-active="false"')
  })

  // Why the style and not just mountedness: paintability drives the slot's `display`, and
  // display:none is the exact park that stops Chromium producing frames. A mounted pane inside a
  // display:none slot still goes dark, so mount assertions alone cannot see this regression.
  it('paints the slot of a remotely viewed inactive browser pane', () => {
    expect(slotDisplay('browser-b')).toBe('none')

    cleanup()
    mocks.remotelyViewedPageIds.add('page-b')

    expect(slotDisplay('browser-b')).toBe('flex')
  })

  it('parks a watched page off every host at a desktop size instead of hiding it', () => {
    mocks.remotelyViewedPageIds.add('page-b')
    const slot = slotElement('browser-b')

    expect(slot.dataset.browserSlotPlacement).toBe('parked')
    expect(slot.style.width).toBe('1280px')
    expect(slot.style.height).toBe('800px')
    expect(slot.style.opacity).toBe('0')
    expect(slot.style.pointerEvents).toBe('none')
  })

  it('stops hosting pages in tab groups while the workbench is hidden', () => {
    expect(slotElement('browser-a').dataset.browserSlotPlacement).toBe('hosted')
    cleanup()

    act(() => setBrowserWorkbenchVisible(false))
    expect(slotElement('browser-a').dataset.browserSlotPlacement).toBe('hidden')
  })

  it('moves a page onto the host that claims it without remounting the pane', () => {
    const slot = slotElement('browser-b')
    expect(slot.dataset.browserSlotPlacement).toBe('hidden')

    act(() => setBrowserPageHostClaim('side', { kind: 'chat-panel', browserTabId: 'browser-b' }))
    expect(slot.dataset.browserSlotPlacement).toBe('hosted')
    expect(slot.dataset.browserSlotHost).toBe('chat-panel')
    expect(slot.style.position).toBe('fixed')
    const pane = slot.querySelector('[data-browser-pane-id="browser-b"]')
    expect(pane?.getAttribute('data-browser-pane-active')).toBe('true')
    expect(pane?.getAttribute('data-browser-find-shortcut-scope')).toBe('focused')

    act(() => setBrowserPageHostClaim('side', null))
    // Retained while the worktree is active, so leaving the host does not reload the page.
    expect(slot.querySelector('[data-browser-pane-id="browser-b"]')).toBe(pane)
    expect(slot.dataset.browserSlotPlacement).toBe('hidden')
  })

  it('lets the chat side panel win when it and the floating panel claim one page', () => {
    act(() => {
      setBrowserPageHostClaim('float', { kind: 'floating', browserTabId: 'browser-a' })
      setBrowserPageHostClaim('side', { kind: 'chat-panel', browserTabId: 'browser-a' })
    })
    expect(slotElement('browser-a').dataset.browserSlotHost).toBe('chat-panel')
  })

  // Why DOM order and not just presence: the host-row pane carries no guest and paints over
  // whichever webview the group was showing. Both siblings are absolutely positioned onto the same
  // anchor, so the only thing putting it on top is being last — a reorder is invisible to every
  // other assertion here and would bury it under a guest.
  it('renders the client-hosted host-row pane after every browser slot', () => {
    applyClientHostedBrowserRows({ worktreeId: 'wt-1', rows: [HOST_ROW] })
    selectClientHostedBrowserRow({
      worktreeId: 'wt-1',
      browserPageId: HOST_ROW.browserPageId,
      groupId: 'group-1',
      groupActiveTabIdAtSelection: 'tab-a'
    })

    showWorktree('wt-1', true)
    const view = render(<BrowserPaneOverlayLayer worktreeId="wt-1" />)

    const ordered = [
      ...view.container.querySelectorAll(
        '[data-browser-overlay-tab-id],[data-client-hosted-browser-host-row-pane]'
      )
    ].map(
      (node) =>
        node.getAttribute('data-browser-overlay-tab-id') ??
        `host-row:${node.getAttribute('data-client-hosted-browser-host-row-pane')}`
    )
    expect(ordered).toEqual(['browser-a', 'browser-b', 'host-row:page-hosted'])
  })
})

function renderOverlay({ isWorktreeActive }: { isWorktreeActive: boolean }): string {
  return renderToStaticMarkup(<Layer visible={isWorktreeActive} />)
}

function slotElement(browserTabId: string): HTMLElement {
  showWorktree('wt-1', true)
  const view = render(<BrowserPaneOverlayLayer worktreeId="wt-1" />)
  const slot = view.container.querySelector<HTMLElement>(
    `[data-browser-overlay-tab-id="${browserTabId}"]`
  )
  if (!slot) {
    throw new Error(`no overlay slot rendered for ${browserTabId}`)
  }
  return slot
}

function slotDisplay(browserTabId: string): string {
  showWorktree('wt-1', true)
  const view = render(<BrowserPaneOverlayLayer worktreeId="wt-1" />)
  const slot = view.container.querySelector<HTMLElement>(
    `[data-browser-overlay-tab-id="${browserTabId}"]`
  )
  if (!slot) {
    throw new Error(`no overlay slot rendered for ${browserTabId}`)
  }
  return slot.style.display
}

function createState(): MockAppState {
  const browserA = createBrowserTab('browser-a', ['page-a'])
  const browserB = createBrowserTab('browser-b', ['page-b'])
  const tabA = createUnifiedBrowserTab('tab-a', browserA.id, 0)
  const tabB = createUnifiedBrowserTab('tab-b', browserB.id, 1)

  return {
    browserTabsByWorktree: { 'wt-1': [browserA, browserB] },
    unifiedTabsByWorktree: { 'wt-1': [tabA, tabB] },
    groupsByWorktree: {
      'wt-1': [
        {
          id: 'group-1',
          worktreeId: 'wt-1',
          activeTabId: tabA.id,
          tabOrder: [tabA.id, tabB.id]
        }
      ]
    },
    // Default: the browser's own group holds focus, so active === focused.
    activeGroupIdByWorktree: { 'wt-1': 'group-1' },
    focusGroup: mocks.focusGroup
  }
}

function createUnifiedBrowserTab(id: string, browserTabId: string, sortOrder: number): Tab {
  return {
    id,
    entityId: browserTabId,
    groupId: 'group-1',
    worktreeId: 'wt-1',
    contentType: 'browser',
    label: id,
    customLabel: null,
    color: null,
    sortOrder,
    createdAt: sortOrder + 1
  }
}

function createBrowserTab(id: string, pageIds: string[]): BrowserTabState {
  return {
    id,
    worktreeId: 'wt-1',
    label: id,
    sessionProfileId: null,
    activePageId: pageIds[0] ?? null,
    pageIds,
    url: 'about:blank',
    title: id,
    loading: false,
    faviconUrl: null,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 1
  }
}
