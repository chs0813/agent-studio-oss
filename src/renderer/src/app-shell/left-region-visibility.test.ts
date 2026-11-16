import { describe, expect, it } from 'vitest'
import type { ProjectExtensionView, TopLevelView } from '../../../shared/ui-chrome-types'
import { LEFT_SUBMENU_BY_VIEW, listLeftSubmenuViews } from './left-submenu'
import { resolveLeftRegionVisibility } from './left-region-visibility'

function visibility(
  activeView: TopLevelView,
  options: { activeProjectExtension?: ProjectExtensionView | null; sidebarOpen?: boolean } = {}
): ReturnType<typeof resolveLeftRegionVisibility> {
  return resolveLeftRegionVisibility({
    activeView,
    activeProjectExtension: options.activeProjectExtension ?? null,
    sidebarOpen: options.sidebarOpen ?? true
  })
}

describe('resolveLeftRegionVisibility', () => {
  it('shows both left columns over the workspace collection on the workspace view', () => {
    expect(visibility('terminal')).toEqual({
      showSidebar: true,
      showNavigationRail: true,
      collection: 'worktree'
    })
  })

  it('keeps the navigation rail while collapsing the collection column', () => {
    expect(visibility('terminal', { sidebarOpen: false })).toEqual({
      showSidebar: true,
      showNavigationRail: false,
      collection: 'worktree'
    })
  })

  it('mounts no left column on the full-page navigation surfaces', () => {
    for (const activeView of ['settings', 'activity', 'space'] as const) {
      expect(visibility(activeView, { activeProjectExtension: 'rooms' })).toEqual({
        showSidebar: false,
        showNavigationRail: false,
        collection: 'none'
      })
    }
  })

  // Why: a project extension is the collection for its own product area. If the
  // workspace tree stayed mounted, the collection column would hold two competing
  // lists and the extension would sit beside the list it replaces.
  it('hands the collection column to each project extension', () => {
    expect(visibility('terminal', { activeProjectExtension: 'agent-chats' }).collection).toBe(
      'agent-chat'
    )
    expect(visibility('terminal', { activeProjectExtension: 'rooms' }).collection).toBe('room')
    expect(visibility('terminal', { activeProjectExtension: 'agent-directory' }).collection).toBe(
      'none'
    )
  })

  // Why: collapsing the rail hides the product-area navigation, not the list of
  // things inside the selected area. Unmounting the collection here would also
  // unmount the drawers the workspace column hosts.
  it('keeps the collection mounted when the rail is collapsed', () => {
    expect(
      visibility('terminal', { activeProjectExtension: 'agent-chats', sidebarOpen: false })
    ).toEqual({
      showSidebar: true,
      showNavigationRail: false,
      collection: 'agent-chat'
    })
  })

  // Why: an extension only ever replaces the workspace surface. A stale id left on
  // another view must not be read as "the extension is open" and blank the column.
  it('ignores a project extension id on a non-terminal view', () => {
    expect(visibility('tasks', { activeProjectExtension: 'rooms' })).toEqual({
      showSidebar: true,
      showNavigationRail: true,
      collection: 'worktree'
    })
  })

  // Why an area with declared sub-menus outranks the workspace tree: the tree lists checkouts,
  // which is one area's sub-menu rather than the fallback for all of them. The two sets are
  // asserted together so an area can neither start reporting a tree it never had nor silently
  // keep a tree after declaring sub-menus of its own.
  it('reports the sub-menu collection for areas that declared one, and the tree for the rest', () => {
    const declared = listLeftSubmenuViews().filter((view) => LEFT_SUBMENU_BY_VIEW[view] !== null)
    const undeclared = listLeftSubmenuViews().filter((view) => LEFT_SUBMENU_BY_VIEW[view] === null)

    expect(declared).toEqual(['workflow', 'super-factory'])
    for (const view of declared) {
      expect(visibility(view).collection).toBe('submenu')
    }
    for (const view of undeclared) {
      // The three full-page surfaces have no column at all, so only the rest are trees.
      if (view === 'settings' || view === 'activity' || view === 'space') {
        continue
      }
      expect(visibility(view).collection).toBe('worktree')
    }
  })

  // Why: the collection column is the selected area's own list, so collapsing the rail must not
  // take it away — the same contract the workspace tree and the project extensions already have.
  it('keeps a declared sub-menu mounted when the rail is collapsed', () => {
    expect(visibility('workflow', { sidebarOpen: false })).toEqual({
      showSidebar: true,
      showNavigationRail: false,
      collection: 'submenu'
    })
  })

  // Why this belongs here rather than beside the sheets: the companion board sheets portal to
  // document.body, so they cannot read either left column and instead place themselves at
  // `APP_NAVIGATION_RAIL_WIDTH + tree width` — arithmetic that is only valid while the rail and
  // the tree are shown by one flag. This function is what decides that, so this is where a view
  // that decouples them should fail, naming the surfaces it would misplace.
  it('shows the navigation rail exactly when it shows a collection column, on every view', () => {
    // Why the list is derived rather than written out: a hand-written list of "every view" is a
    // second source of truth that silently stops covering the domain the moment a view is added —
    // which is exactly what happened here when `super-factory` arrived. The lister walks
    // `LEFT_SUBMENU_BY_VIEW`, which is a `Record<TopLevelView, …>`, so it cannot miss a view
    // without failing to compile.
    const topLevelViews = listLeftSubmenuViews()
    const decoupled: string[] = []

    for (const activeView of topLevelViews) {
      for (const sidebarOpen of [true, false]) {
        const result = visibility(activeView, { sidebarOpen })
        if (!result.showSidebar) {
          continue
        }
        if (result.showNavigationRail !== sidebarOpen) {
          decoupled.push(`${activeView} (sidebarOpen=${String(sidebarOpen)})`)
        }
      }
    }

    expect(decoupled).toEqual([])
  })
})
