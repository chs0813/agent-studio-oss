import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function StudioNavigationButton({
  label,
  active,
  onClick,
  children,
  extension,
  expanded,
  disabled
}: {
  label: string
  active?: boolean
  onClick: () => void
  children?: ReactNode
  extension?: string
  expanded?: boolean
  disabled?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      data-project-extension={extension}
      aria-current={active ? 'page' : undefined}
      aria-expanded={expanded}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors disabled:pointer-events-none disabled:opacity-50',
        active
          ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
      )}
      onClick={onClick}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {children}
    </button>
  )
}
