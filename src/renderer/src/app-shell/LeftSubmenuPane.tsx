import { cn } from '@/lib/utils'
import { ResizableCollectionPane } from '@/components/sidebar/ResizableCollectionPane'
import { useAppStore } from '@/store'
import { resolveActiveLeftSubmenu } from './left-submenu'

/**
 * The collection column for an area that declares sub-menus of its own.
 *
 * Why this exists as one component rather than per area: the column is not the workflow engines'
 * or the workshops' — it is whatever the navigation selected, and each area answers with a list.
 * The areas differ only in the list they declare, so they share the column and differ in data.
 *
 * Why the selection is read from the store rather than held here: the workspace column renders
 * what this column selects, so the value has to outlive both. See `selectedLeftSubmenuId` for why
 * it is a candidate that each area resolves against its own entries.
 *
 * `embedded` mirrors the other collection panes: the shell passes it when the column has degraded
 * to an overlay, where the overlay owns the width and the edge.
 */
export const LEFT_SUBMENU_PANE_WIDTH = 220

export function LeftSubmenuPane({
  embedded = false
}: {
  embedded?: boolean
}): React.JSX.Element | null {
  const activeView = useAppStore((state) => state.activeView)
  const selectedId = useAppStore((state) => state.selectedLeftSubmenuId)
  const pendingWorkflowRunId = useAppStore((state) => state.pendingWorkflowRunId)
  const setSelectedId = useAppStore((state) => state.setSelectedLeftSubmenuId)
  // Why the linked run is passed in rather than the raw selection: a run another surface linked to
  // has to show in the one entry that can render it, and both columns have to agree on which entry
  // that is. Reading the store field alone here would highlight an entry the workspace is not
  // rendering.
  const active = resolveActiveLeftSubmenu({
    activeView,
    selectedId,
    pendingWorkflowRunId
  })
  if (active === null) {
    return null
  }
  const { submenu, selected } = active

  return (
    <ResizableCollectionPane
      defaultWidth={LEFT_SUBMENU_PANE_WIDTH}
      embedded={embedded}
      className={cn(
        'flex h-full min-h-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        // Why the edge is conditional: in overlay mode the shell's column already draws the border
        // that separates it from the workspace, and a second one here reads as a two-pixel seam.
        embedded ? 'w-full flex-1' : 'shrink-0 border-r border-sidebar-border'
      )}
      data-left-submenu-pane
      data-left-submenu-view={activeView}
      aria-label={submenu.title()}
    >
      <header
        className={cn(
          'flex h-14 shrink-0 items-center gap-2 border-b border-sidebar-border',
          // Why the right padding is wider when embedded: the overlay's close control is pinned to
          // the top-right of this header, which is exactly where a collection puts its controls.
          embedded ? 'pl-3 pr-10' : 'px-3'
        )}
        style={
          !embedded
            ? { paddingLeft: 'calc(0.75rem + var(--collection-header-left-inset, 0px))' }
            : undefined
        }
      >
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{submenu.title()}</h2>
      </header>
      <nav className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {submenu.entries.map((entry) => {
          const isSelected = selected?.id === entry.id
          return (
            <button
              key={entry.id}
              type="button"
              data-left-submenu-entry={entry.id}
              aria-current={isSelected ? 'page' : undefined}
              onClick={() => setSelectedId(entry.id)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors',
                isSelected
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                  : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50'
              )}
            >
              <span className="min-w-0 flex-1 truncate">{entry.label()}</span>
            </button>
          )
        })}
      </nav>
    </ResizableCollectionPane>
  )
}
