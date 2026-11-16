import { describe, expect, it } from 'vitest'
import { APP_NAVIGATION_RAIL_WIDTH } from './AppNavigationRail'
import { resolveCompanionSheetLeftInset } from './workspace-chrome-metrics'

describe('resolveCompanionSheetLeftInset', () => {
  // Regression: the sheets were placed at the tree's width, which was the left block's right edge
  // only for as long as the tree was the left block's first column. With the navigation rail in
  // front of it that offset put the sheet one rail width to the left, over the tree's toolbar.
  it('regression: adds the rail rather than reusing the tree width as the left edge', () => {
    const inset = resolveCompanionSheetLeftInset({ sidebarOpen: true, sidebarWidth: 288 })

    expect(inset.left).not.toBe(288)
    expect(inset.left - 288).toBe(APP_NAVIGATION_RAIL_WIDTH)
  })

  // Why the rail term has to live in the CSS rather than in the number: the tree publishes its
  // in-flight drag width on the same variable the sheet reads, and the sheet follows it every
  // frame. A string that baked the width in would freeze the sheet at the last persisted value.
  it('keeps following the tree through a live drag', () => {
    const inset = resolveCompanionSheetLeftInset({ sidebarOpen: true, sidebarWidth: 280 })

    expect(inset.leftCss).toBe(
      `calc(${APP_NAVIGATION_RAIL_WIDTH}px + var(--workspace-sidebar-live-width, 280px))`
    )
  })

  it('falls back to the persisted width when the variable is absent', () => {
    const inset = resolveCompanionSheetLeftInset({ sidebarOpen: true, sidebarWidth: 320 })

    expect(inset.leftCss).toContain('var(--workspace-sidebar-live-width, 320px)')
    expect(inset.left).toBe(APP_NAVIGATION_RAIL_WIDTH + 320)
  })

  // The rail is hidden exactly when the tree is, so a collapsed tree leaves no left block at all.
  it('anchors to the window edge when the tree is collapsed', () => {
    expect(resolveCompanionSheetLeftInset({ sidebarOpen: false, sidebarWidth: 280 })).toEqual({
      left: 0,
      leftCss: '0px'
    })
  })
})
