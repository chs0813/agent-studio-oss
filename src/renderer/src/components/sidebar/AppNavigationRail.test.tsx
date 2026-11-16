// @vitest-environment happy-dom

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>
}))

vi.mock('./SidebarNav', () => ({
  default: () => <div data-testid="sidebar-nav" />
}))

vi.mock('./SidebarSettingsHelpMenu', () => ({
  SidebarSettingsHelpMenu: () => <button type="button" aria-label="Settings" />
}))

import { APP_NAVIGATION_RAIL_WIDTH, AppNavigationRail } from './AppNavigationRail'

afterEach(cleanup)

describe('AppNavigationRail', () => {
  it('holds the global navigation and the global settings cluster in one column', () => {
    const markup = renderToStaticMarkup(<AppNavigationRail />)

    expect(markup).toContain('data-app-navigation-rail')
    expect(markup).toContain('data-testid="sidebar-nav"')
    expect(markup).toContain('aria-label="Settings"')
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
