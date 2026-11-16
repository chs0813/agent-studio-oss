import { getNavigationRailWidth } from './navigation-rail-width'

// Why: companion board sheets portal to document.body, so they cannot inherit
// these bounds from layout — they must reserve the window chrome explicitly.
export const WORKSPACE_TOP_CHROME_HEIGHT = 36
export const STATUS_BAR_RESERVE_HEIGHT = 24

export type CompanionSheetLeftInset = {
  /**
   * Numeric twin of `leftCss`, for the one place a pointer position is compared against the
   * sheet's edge before the sheet can be measured.
   */
  left: number
  leftCss: string
}

/**
 * Where a left-anchored companion sheet starts.
 *
 * Why the rail is a term of its own: the workspace tree used to be the left block's first
 * column, so the tree's own width doubled as the left block's right edge and the sheets were
 * placed at `left: <tree width>`. The global navigation rail is that first column now and the
 * tree is its flex sibling, so the tree's width no longer says where the left block ends — it
 * says where the left block would end if the rail were not there. Every sheet using it landed
 * one rail width too far left, over the right-hand slice of the tree, which also buried the
 * toolbar button that opens the sheet.
 *
 * Why this may add a constant rather than measure the rail: the rail and the tree are shown by a
 * single flag — `resolveLeftRegionVisibility` returns `showNavigationRail: sidebarOpen` — and
 * these sheets only ever mount inside the tree. `left-region-visibility.test.ts` pins that
 * pairing, so decoupling the two fails a test instead of silently misplacing every portalled
 * left-anchored surface.
 *
 * Why the tree term stays a CSS variable: the tree publishes its live drag width, and reading a
 * React value here would snap the sheet back to the last persisted width mid-drag.
 */
export function resolveCompanionSheetLeftInset(options: {
  sidebarOpen: boolean
  sidebarWidth: number
}): CompanionSheetLeftInset {
  if (!options.sidebarOpen) {
    // The rail is hidden exactly when the tree is, so a collapsed tree leaves no left block.
    return { left: 0, leftCss: '0px' }
  }

  const rail = getNavigationRailWidth()
  return {
    left: rail + options.sidebarWidth,
    leftCss: `calc(${rail}px + var(--workspace-sidebar-live-width, ${options.sidebarWidth}px))`
  }
}
