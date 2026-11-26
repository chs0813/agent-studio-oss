import React from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShortcutKeyCombo } from '@/components/ShortcutKeyCombo'
import { useNavigationRailPresentation } from './NavigationRailContext'

export type SidebarNavShortcutCombo = {
  keys: readonly string[]
  doubleTap?: boolean
}

export type SidebarNavItemProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> & {
  label: string
  icon?: LucideIcon
  iconNode?: React.ReactNode
  active?: boolean
  compact?: boolean
  size?: 'default' | 'sm'
  variant?: 'default' | 'subtle'
  badge?: React.ReactNode
  compactDot?: boolean
  compactDotLabel?: string
  compactDotClassName?: string
  shortcuts?: readonly SidebarNavShortcutCombo[]
  revealShortcutsOnHover?: boolean
  tooltip?: React.ReactNode
  trailing?: React.ReactNode
  expanded?: boolean
  current?: 'page' | 'true' | boolean
}

function renderShortcutCombos(
  shortcuts: readonly SidebarNavShortcutCombo[],
  inTooltip: boolean
): React.JSX.Element {
  return (
    <>
      {shortcuts.map((combo) => (
        <ShortcutKeyCombo
          key={combo.keys.join('-')}
          keys={[...combo.keys]}
          doubleTap={combo.doubleTap}
          className={inTooltip ? 'inline-flex gap-0.5' : 'inline-flex gap-0.5'}
          keyCapClassName={
            inTooltip
              ? 'min-w-0 border-background/20 bg-background/10 px-1 py-0 text-[10px] text-background shadow-none'
              : 'min-w-4 border-worktree-sidebar-border/80 bg-worktree-sidebar-foreground/8 px-1 py-px text-[9px] text-worktree-sidebar-foreground/55 shadow-none'
          }
          separatorClassName={
            inTooltip ? 'text-[10px] text-background/70' : 'text-[9px] text-worktree-sidebar-foreground/45'
          }
        />
      ))}
    </>
  )
}

export function SidebarNavItem({
  label,
  icon: Icon,
  iconNode,
  active = false,
  compact: compactOverride,
  size = 'default',
  variant = 'default',
  badge,
  compactDot = false,
  compactDotLabel,
  compactDotClassName,
  shortcuts,
  revealShortcutsOnHover = false,
  tooltip,
  trailing,
  expanded,
  current,
  className,
  onClick,
  disabled,
  'aria-label': ariaLabel,
  title,
  ...rest
}: SidebarNavItemProps): React.JSX.Element {
  const presentation = useNavigationRailPresentation()
  const compact = compactOverride ?? presentation.compact
  const ariaCurrent =
    current === undefined ? (active ? 'page' : undefined) : current === false ? undefined : current

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>): void => {
    onClick?.(event)
    if (!event.defaultPrevented && expanded === undefined) {
      presentation.onNavigate?.()
    }
  }

  const iconElement =
    iconNode ??
    (Icon ? (
      <Icon
        aria-hidden
        className={cn(
          'size-4 shrink-0',
          !active && 'text-worktree-sidebar-foreground/30'
        )}
        strokeWidth={active ? 2.25 : 1.75}
      />
    ) : null)

  const button = (
    <button
      type="button"
      disabled={disabled}
      aria-label={ariaLabel ?? (compact ? label : undefined)}
      aria-current={ariaCurrent}
      aria-expanded={expanded}
      title={compact && !presentation.tooltipAvailable ? (title ?? label) : title}
      onClick={handleClick}
      className={cn(
        'flex w-full items-center rounded-md text-left font-medium tracking-tight transition-colors',
        disabled && 'pointer-events-none opacity-50',
        size === 'sm' ? 'text-xs font-normal' : 'text-[13px]',
        compact ? 'justify-center px-0 py-1.5' : 'gap-2 px-2 py-1.5',
        variant === 'subtle' && !active && 'bg-worktree-sidebar-foreground/5',
        active
          ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8',
        variant === 'subtle' && 'group',
        className
      )}
      {...rest}
    >
      {iconElement ? (
        <span className="relative inline-flex shrink-0 items-center justify-center">
          {iconElement}
          {compact && compactDot ? (
            <span
              data-nav-compact-dot=""
              aria-label={compactDotLabel}
              className={cn(
                'absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-primary ring-1 ring-worktree-sidebar',
                compactDotClassName
              )}
            />
          ) : null}
        </span>
      ) : null}
      {!compact ? (
        <>
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {badge}
          {shortcuts && shortcuts.length > 0 ? (
            <span
              className={cn(
                'pointer-events-none shrink-0 items-center gap-1',
                revealShortcutsOnHover ? 'hidden group-hover:flex group-focus-within:flex' : 'flex'
              )}
            >
              {renderShortcutCombos(shortcuts, false)}
            </span>
          ) : null}
          {trailing}
        </>
      ) : null}
    </button>
  )

  if (!presentation.tooltipAvailable || (!compact && !tooltip)) {
    return button
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="flex items-center gap-1.5">
        {tooltip ?? (
          <>
            <span>{label}</span>
            {shortcuts && shortcuts.length > 0 ? renderShortcutCombos(shortcuts, true) : null}
          </>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
