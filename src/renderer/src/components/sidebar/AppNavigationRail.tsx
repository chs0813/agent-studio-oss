import React, { useMemo } from 'react'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SidebarSettingsHelpMenu } from './SidebarSettingsHelpMenu'
import SidebarNav from './SidebarNav'
import {
  NAVIGATION_RAIL_COLLAPSE_THRESHOLD,
  NAVIGATION_RAIL_DEFAULT_WIDTH,
  getNavigationRailExpandedWidth,
  getNavigationRailWidth,
  isNavigationRailCompact,
  resetNavigationRailToDefault,
  setNavigationRailCompact,
  setNavigationRailWidth,
  toggleNavigationRailCompact,
  useNavigationRailCompact,
  useNavigationRailWidth
} from './navigation-rail-width'
import { NavigationRailPresentationContext } from './NavigationRailContext'
import { translate } from '@/i18n/i18n'
import { StudioPendingActionsWatcher } from '../studio-ops/StudioPendingActionsWatcher'

function beginRailResize(event: React.PointerEvent<HTMLButtonElement>): void {
  event.preventDefault()
  const startX = event.clientX
  const startWidth = getNavigationRailWidth()
  const startedCompact = isNavigationRailCompact()
  const startExpandedWidth = getNavigationRailExpandedWidth()
  const apply = (clientX: number, persist: boolean): void => {
    const nextWidth = startWidth + clientX - startX
    if (nextWidth < NAVIGATION_RAIL_COLLAPSE_THRESHOLD) {
      setNavigationRailCompact(true, persist)
      return
    }
    if (startedCompact && nextWidth <= startExpandedWidth) {
      setNavigationRailCompact(false, persist)
      return
    }
    setNavigationRailWidth(nextWidth, persist)
  }
  const move = (next: PointerEvent): void => apply(next.clientX, false)
  const end = (next: PointerEvent): void => {
    apply(next.clientX, true)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    document.body.style.cursor = ''
  }
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
}

/** Default width of the global navigation region; the reader can drag it wider or narrower. */
export const APP_NAVIGATION_RAIL_WIDTH = NAVIGATION_RAIL_DEFAULT_WIDTH

/**
 * The shell's global navigation region.
 *
 * Why it is its own column: the navigation answers "which product area am I in",
 * which only changes when the user says so. The worktree tree answers "which
 * checkout am I in", which changes with the active surface. Held in one column,
 * every surface inherited the other's chrome — which is what made a project
 * extension render next to a workspace list it had nothing to do with.
 *
 * The settings/help cluster belongs here rather than in the collection column:
 * it opens global surfaces, and it must stay reachable on the surfaces that have
 * no collection of their own.
 */
export function AppNavigationRail({ style }: { style?: React.CSSProperties }): React.JSX.Element {
  const width = useNavigationRailWidth()
  const compact = useNavigationRailCompact()
  const presentation = useMemo(() => ({ compact, tooltipAvailable: true }), [compact])
  const toggleLabel = compact
    ? translate('agentStudio.navigation.expandRail', 'Expand navigation')
    : translate('agentStudio.navigation.collapseRail', 'Collapse navigation')

  return (
    <TooltipProvider delayDuration={400}>
      <NavigationRailPresentationContext.Provider value={presentation}>
        <div
          data-app-navigation-rail=""
          data-navigation-rail-compact={compact ? 'true' : 'false'}
          className="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-worktree-sidebar-border bg-worktree-sidebar"
          style={{ ...style, width }}
        >
          <button
            type="button"
            data-app-navigation-rail-resize
            aria-label={translate('agentStudio.navigation.resize', 'Resize navigation')}
            title={translate('agentStudio.navigation.resize', 'Resize navigation')}
            onPointerDown={beginRailResize}
            onDoubleClick={resetNavigationRailToDefault}
            className="group absolute right-0 top-0 z-30 flex h-full w-2 cursor-col-resize items-stretch justify-end"
          >
            <span className="h-full w-px bg-transparent transition-colors group-hover:bg-ring/50 group-active:bg-ring" />
          </button>
          <StudioPendingActionsWatcher />
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-sleek">
            <SidebarNav />
          </div>
          <div
            className={cn(
              'mt-auto flex shrink-0 border-t border-worktree-sidebar-border py-1.5',
              compact ? 'flex-col items-center gap-1 px-1.5' : 'items-center justify-between px-2'
            )}
          >
            <SidebarSettingsHelpMenu />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-app-navigation-rail-toggle=""
                  aria-label={toggleLabel}
                  aria-pressed={compact}
                  className="text-muted-foreground"
                  onClick={toggleNavigationRailCompact}
                >
                  {compact ? (
                    <PanelLeftOpen className="size-3.5" />
                  ) : (
                    <PanelLeftClose className="size-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side={compact ? 'right' : 'top'} sideOffset={4}>
                {toggleLabel}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </NavigationRailPresentationContext.Provider>
    </TooltipProvider>
  )
}

export default AppNavigationRail
