import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export function StudioNavigationSection({
  label,
  active,
  children
}: {
  label: string
  active: boolean
  children: ReactNode
}): React.JSX.Element {
  const [manualOpen, setExpanded] = useState<boolean | null>(null)
  const open = manualOpen ?? active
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
