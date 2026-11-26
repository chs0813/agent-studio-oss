// @vitest-environment happy-dom

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <span data-testid="tooltip-content">{children}</span>
  )
}))

vi.mock('./SidebarNav', () => ({
  default: () => <div data-testid="sidebar-nav" />
}))

vi.mock('./SidebarSettingsHelpMenu', () => ({
  SidebarSettingsHelpMenu: () => <button type="button" aria-label="Settings" />
}))

import { APP_NAVIGATION_RAIL_WIDTH, AppNavigationRail } from './AppNavigationRail'
import {
  NAVIGATION_RAIL_COMPACT_WIDTH,
  resetNavigationRailStateForTests
} from './navigation-rail-width'

beforeEach(() => {
  window.localStorage.clear()
  resetNavigationRailStateForTests()
})

afterEach(() => {
  cleanup()
})

describe('AppNavigationRail', () => {
  it('holds the global navigation and the global settings cluster in one column', () => {
    const markup = renderToStaticMarkup(<AppNavigationRail />)

    expect(markup).toContain('data-app-navigation-rail')
    expect(markup).toContain('data-testid="sidebar-nav"')
    expect(markup).toContain('aria-label="Settings"')
    expect(markup).toContain('data-app-navigation-rail-toggle')
  })

  // Why: the rail's own width wins over any inherited style, and a drag both resizes it live
  // and is kept for this device; a double-click returns it to the default.
  it('sizes itself from its own width and lets the reader drag it', () => {
    expect(APP_NAVIGATION_RAIL_WIDTH).toBe(200)
    const { container } = render(<AppNavigationRail style={{ width: 999 }} />)
    const rail = container.querySelector<HTMLElement>('[data-app-navigation-rail]')
    const handle = container.querySelector('[data-app-navigation-rail-resize]')
    expect(rail?.style.width).toBe('200px')
    if (!handle) {
      throw new Error('resize handle missing')
    }
    fireEvent.pointerDown(handle, { clientX: 200 })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 260 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 260 }))
    })
    expect(rail?.style.width).toBe('260px')
    expect(window.localStorage.getItem('agentStudio.navigationRailWidth')).toBe('260')
    fireEvent.doubleClick(handle)
    expect(rail?.style.width).toBe('200px')
  })

  it('toggles compact icon mode via the footer button and preserves expanded width across reloads', () => {
    const { container, unmount } = render(<AppNavigationRail />)
    const rail = container.querySelector<HTMLElement>('[data-app-navigation-rail]')
    const handle = container.querySelector('[data-app-navigation-rail-resize]')!
    fireEvent.pointerDown(handle, { clientX: 200 })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 250 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 250 }))
    })
    expect(rail?.style.width).toBe('250px')

    const toggle = container.querySelector<HTMLButtonElement>('[data-app-navigation-rail-toggle]')!
    fireEvent.click(toggle)
    expect(rail?.style.width).toBe(`${NAVIGATION_RAIL_COMPACT_WIDTH}px`)
    expect(rail?.getAttribute('data-navigation-rail-compact')).toBe('true')
    expect(window.localStorage.getItem('agentStudio.navigationRailCompact')).toBe('1')
    expect(window.localStorage.getItem('agentStudio.navigationRailWidth')).toBe('250')

    // Simulated restart reads both compact state and previous expanded width from localStorage.
    unmount()
    resetNavigationRailStateForTests()
    const remounted = render(<AppNavigationRail />)
    const remountedRail = remounted.container.querySelector<HTMLElement>('[data-app-navigation-rail]')
    expect(remountedRail?.style.width).toBe(`${NAVIGATION_RAIL_COMPACT_WIDTH}px`)
    expect(remountedRail?.getAttribute('data-navigation-rail-compact')).toBe('true')

    const expandButton = remounted.container.querySelector<HTMLButtonElement>(
      '[data-app-navigation-rail-toggle]'
    )!
    fireEvent.click(expandButton)
    expect(remountedRail?.style.width).toBe('250px')
    expect(remountedRail?.getAttribute('data-navigation-rail-compact')).toBe('false')
    expect(window.localStorage.getItem('agentStudio.navigationRailCompact')).toBe('0')
  })

  it('snaps to compact below drag threshold and restores previous width when dragged back out', () => {
    const { container } = render(<AppNavigationRail />)
    const rail = container.querySelector<HTMLElement>('[data-app-navigation-rail]')
    const handle = container.querySelector('[data-app-navigation-rail-resize]')!

    // First set expanded width to 240px.
    fireEvent.pointerDown(handle, { clientX: 200 })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 240 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 240 }))
    })
    expect(rail?.style.width).toBe('240px')

    // Drag left below 120px threshold -> snaps to 52px compact mode.
    fireEvent.pointerDown(handle, { clientX: 240 })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 100 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 100 }))
    })
    expect(rail?.style.width).toBe(`${NAVIGATION_RAIL_COMPACT_WIDTH}px`)
    expect(rail?.getAttribute('data-navigation-rail-compact')).toBe('true')

    // Drag right past 120px threshold -> restores previous 240px expanded width.
    fireEvent.pointerDown(handle, { clientX: 52 })
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 130 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 130 }))
    })
    expect(rail?.style.width).toBe('240px')
    expect(rail?.getAttribute('data-navigation-rail-compact')).toBe('false')
  })

  // Why: the settings cluster opens global surfaces, so it must stay reachable on
  // surfaces whose collection column is absent. Keeping it outside the scrolling
  // region is what holds it at the bottom of the rail instead of letting it scroll
  // away with the navigation items.
  it('keeps the settings cluster outside the scrolling navigation area', () => {
    const { container } = render(<AppNavigationRail />)
    const scrollArea = container.querySelector('.overflow-y-auto')

    expect(scrollArea).not.toBeNull()
    expect(scrollArea?.querySelector('[aria-label="Settings"]')).toBeNull()
    expect(container.querySelector('[aria-label="Settings"]')).not.toBeNull()
  })
})
