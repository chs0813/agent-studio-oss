import type { ProjectExtensionView, TopLevelView } from '../../../shared/ui-chrome-types'
import { LEFT_SUBMENU_BY_VIEW } from './left-submenu'

/**
 * Full-page navigation surfaces own the entire content area, so no left column
 * mounts on them. Kept as one set because the shell has to answer two questions
 * from it — "does the region exist at all" and "which column fills it" — and two
 * hand-written negations of the same list drift apart.
 */
const FULL_PAGE_VIEWS: ReadonlySet<TopLevelView> = new Set<TopLevelView>([
  'settings',
  'activity',
  'space'
])

/**
 * What the collection column holds.
 *
 * Why a closed set rather than a render callback: the navigation and the shell
 * have to agree on what the column is showing — the navigation highlights the
 * entry, the shell decides whether to mount the workspace tree or a collection
 * region — and a union turns an unhandled area into a type error instead of an
 * empty column.
 */
export type LeftCollectionKind = 'worktree' | 'agent-chat' | 'room' | 'submenu' | 'none'

/**
 * Why a Record and not a switch: it is exhaustive over the extension union by
 * construction, so adding an extension fails to compile here rather than
 * silently falling through to the workspace tree.
 */
const COLLECTION_BY_EXTENSION: Record<ProjectExtensionView, LeftCollectionKind> = {
  'studio-dashboard': 'none',
  'studio-knowledge': 'none',
  'studio-files': 'none',
  'studio-subscriptions': 'none',
  'studio-tools': 'none',
  'studio-easel': 'none',
  'studio-external-agents': 'none',
  'agent-chats': 'agent-chat',
  rooms: 'room',
  'agent-directory': 'none',
  // Retained extension callers still use their original workspace route. New navigation is top-level.
  'super-factory': 'worktree'
}

export type LeftRegionVisibilityInput = {
  activeView: TopLevelView
  activeProjectExtension: ProjectExtensionView | null
  sidebarOpen: boolean
}

export type LeftRegionVisibility = {
  /** Any left column is on screen. */
  showSidebar: boolean
  /** ① The global navigation column mounts. */
  showNavigationRail: boolean
  /** ② What the collection column holds. */
  collection: LeftCollectionKind
}

/**
 * Decides which of the two left columns are on screen, and what the collection
 * column holds.
 *
 * Why the collection is not gated on `sidebarOpen`: collapsing the rail hides the
 * product-area navigation, not the list of things inside the selected area. The
 * workspace tree already collapses to a zero-width column of its own accord, and
 * gating it here would also unmount the drawers it hosts.
 *
 * Why a project extension replaces the workspace tree: the extension *is* the
 * collection for its product area. Leaving the tree mounted would put a workspace
 * list beside the surface the user opened to get away from the workspace, and
 * would give the collection column two competing lists.
 *
 * Why the other top-level pages keep the workspace tree: their own sub-menus are
 * not defined yet (the four-region design doc records this as an open item), and a
 * fallback that still selects a workspace beats an empty column. An area that has
 * since declared sub-menus reports `'submenu'` instead — see `LEFT_SUBMENU_BY_VIEW`.
 */
export function resolveLeftRegionVisibility({
  activeView,
  activeProjectExtension,
  sidebarOpen
}: LeftRegionVisibilityInput): LeftRegionVisibility {
  const showSidebar = !FULL_PAGE_VIEWS.has(activeView)
  if (!showSidebar) {
    return { showSidebar, showNavigationRail: false, collection: 'none' }
  }
  // Why the terminal guard: an extension only ever replaces the workspace surface,
  // so a stale id on any other view must not be read as "the extension is open".
  const collection: LeftCollectionKind =
    activeView === 'terminal' && activeProjectExtension !== null
      ? COLLECTION_BY_EXTENSION[activeProjectExtension]
      : // Why an area with declared sub-menus outranks the workspace tree: the tree lists
        // checkouts, which is one area's sub-menu rather than the fallback for all of them. An
        // area that declares sub-menus has said what its column holds; an area with `null` has
        // not been decided yet, and the tree is the transitional stand-in for it.
        LEFT_SUBMENU_BY_VIEW[activeView] !== null
        ? 'submenu'
        : 'worktree'
  return { showSidebar, showNavigationRail: sidebarOpen, collection }
}
