import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { SidebarNavItem } from './SidebarNavItem'

export function StudioNavigationButton({
  label,
  icon,
  active,
  onClick,
  children,
  badge,
  compactDot,
  extension,
  expanded,
  disabled
}: {
  label: string
  icon?: LucideIcon
  active?: boolean
  onClick: () => void
  children?: ReactNode
  badge?: ReactNode
  compactDot?: boolean
  extension?: string
  expanded?: boolean
  disabled?: boolean
}): React.JSX.Element {
  return (
    <SidebarNavItem
      label={label}
      icon={icon}
      active={active}
      disabled={disabled}
      data-project-extension={extension}
      expanded={expanded}
      badge={badge}
      compactDot={compactDot}
      trailing={children}
      onClick={onClick}
    />
  )
}
