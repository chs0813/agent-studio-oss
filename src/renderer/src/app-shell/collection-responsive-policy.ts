import { RIGHT_SIDEBAR_MIN_WIDTH } from '@/components/right-sidebar/right-sidebar-width'

/**
 * The narrowest the centre column is allowed to get before the shell starts
 * giving ground.
 *
 * Why one number for every area: the centre column holds a conversation in the
 * Agent-session area and a conversation in the Room area, and both stop being
 * readable at the same width. Two numbers would let the same window be
 * acceptable in one area and cramped in the other.
 */
export const COLLECTION_MIN_CENTER_WIDTH = 480

/**
 * The widest right sidebar that still leaves the centre column its minimum beside the left
 * columns and the collection. Never below the sidebar's own minimum; whether even that fits is the
 * policy's call (`suppressRightSidebar`).
 */
export function fitRightSidebarWidth({
  shellWidth,
  globalSidebarWidth,
  collectionWidth,
  rightSidebarWidth
}: Pick<
  CollectionResponsivePolicyInput,
  'shellWidth' | 'globalSidebarWidth' | 'collectionWidth' | 'rightSidebarWidth'
>): number {
  if (!Number.isFinite(shellWidth) || shellWidth <= 0) {
    return rightSidebarWidth
  }
  const room = shellWidth - globalSidebarWidth - collectionWidth - COLLECTION_MIN_CENTER_WIDTH
  return Math.min(rightSidebarWidth, Math.max(RIGHT_SIDEBAR_MIN_WIDTH, Math.floor(room)))
}

export type CollectionResponsivePolicyInput = {
  /** Whether any collection column is on screen at all. */
  active: boolean
  shellWidth: number
  /** Width of the navigation column, i.e. everything left of the collection. */
  globalSidebarWidth: number
  collectionWidth: number
  rightSidebarOpen: boolean
  rightSidebarWidth: number
}

export type CollectionResponsivePolicy = {
  suppressRightSidebar: boolean
  collectionMode: 'inline' | 'overlay'
  centerConstrained: boolean
}

/**
 * Decides how the collection column degrades when the window is too narrow to
 * keep it beside the centre column.
 *
 * Why the caller supplies the widths instead of this reading them: which areas
 * mount a collection column, and how wide that column has dragged itself, are
 * both the shell's business. This only answers what to do with the numbers.
 */
export function resolveCollectionResponsivePolicy({
  active,
  shellWidth,
  globalSidebarWidth,
  collectionWidth,
  rightSidebarOpen,
  rightSidebarWidth
}: CollectionResponsivePolicyInput): CollectionResponsivePolicy {
  if (!active || !Number.isFinite(shellWidth) || shellWidth <= 0) {
    return {
      suppressRightSidebar: false,
      collectionMode: 'inline',
      centerConstrained: false
    }
  }

  const inlineCollectionMinimum = globalSidebarWidth + collectionWidth + COLLECTION_MIN_CENTER_WIDTH
  const collectionMode = shellWidth < inlineCollectionMinimum ? 'overlay' : 'inline'

  return {
    // Why the narrowest panel, not the stored width: a width dragged wide in a bigger window is
    // narrowed to what fits (see fitRightSidebarWidth). Judging by the stored width instead hid the
    // panel for good whenever that width exceeded the room left, and the toggle looked dead.
    suppressRightSidebar:
      rightSidebarOpen &&
      shellWidth < inlineCollectionMinimum + Math.min(rightSidebarWidth, RIGHT_SIDEBAR_MIN_WIDTH),
    collectionMode,
    centerConstrained: shellWidth < globalSidebarWidth + COLLECTION_MIN_CENTER_WIDTH
  }
}
