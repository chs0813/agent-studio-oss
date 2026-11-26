import type React from 'react'
import { cn } from '@/lib/utils'
import { useReportBrowserWorkbenchVisible } from './browser-pane/page-layer/browser-page-hosts'

// Why: browser pages are not inside the workbench (they live in the app-level page layer), so
// hiding it never stops a guest painting; it only tells the layer its tab groups are off screen.
export function TerminalWorkbenchContainer({
  isVisible,
  children,
  className
}: {
  isVisible: boolean
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  useReportBrowserWorkbenchVisible(isVisible)
  return (
    <div
      className={cn(
        isVisible ? 'flex flex-1 min-w-0 min-h-0' : 'hidden flex-1 min-w-0 min-h-0',
        className
      )}
      inert={!isVisible}
      aria-hidden={!isVisible}
      data-terminal-workbench-container=""
    >
      {children}
    </div>
  )
}
