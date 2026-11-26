import { useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, Folder, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  NavigationRailPresentationContext,
  useNavigationRailPresentation
} from './NavigationRailContext'
import { SidebarNavItem } from './SidebarNavItem'

export function StudioNavigationSection({
  label,
  icon = Folder,
  active,
  hasDot = false,
  children
}: {
  label: string
  icon?: LucideIcon
  active: boolean
  hasDot?: boolean
  children: ReactNode
}): React.JSX.Element {
  const [manualOpen, setExpanded] = useState<boolean | null>(null)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const presentation = useNavigationRailPresentation()
  const open = manualOpen ?? active
  const flyoutContext = useMemo(
    () => ({
      compact: false,
      tooltipAvailable: presentation.tooltipAvailable,
      onNavigate: () => setPopoverOpen(false)
    }),
    [presentation.tooltipAvailable]
  )

  if (presentation.compact) {
    return (
      <section aria-label={label} className="mt-1">
        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger asChild>
            <SidebarNavItem
              compact
              icon={icon}
              label={label}
              active={active}
              expanded={popoverOpen}
              compactDot={hasDot}
            />
          </PopoverTrigger>
          <PopoverContent
            side="right"
            align="start"
            sideOffset={8}
            data-navigation-rail-flyout={label}
            className="w-56 border-worktree-sidebar-border bg-worktree-sidebar p-1.5 text-worktree-sidebar-foreground shadow-lg"
          >
            <div className="px-2 py-1 text-[11px] font-semibold tracking-tight text-worktree-sidebar-foreground/50">
              {label}
            </div>
            <NavigationRailPresentationContext.Provider value={flyoutContext}>
              <div className="flex flex-col gap-0.5">{children}</div>
            </NavigationRailPresentationContext.Provider>
          </PopoverContent>
        </Popover>
      </section>
    )
  }

  return (
    <section aria-label={label} className="mt-1">
      <button
        type="button"
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13px] font-medium text-worktree-sidebar-foreground/70 hover:bg-worktree-sidebar-foreground/8',
          active && 'text-worktree-sidebar-foreground'
        )}
        aria-expanded={open}
        onClick={() => setExpanded(!open)}
      >
        <ChevronRight className={cn('size-3.5 shrink-0', open && 'rotate-90')} />
        {label}
      </button>
      {open ? (
        <div className="ml-2 border-l border-worktree-sidebar-border pl-1">{children}</div>
      ) : null}
    </section>
  )
}
