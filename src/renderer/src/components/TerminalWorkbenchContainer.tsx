import type React from 'react'
import { cn } from '@/lib/utils'
import { useAnyBrowserGuestNeedsPaint } from './browser-pane/host-guest/browser-guest-paint-retention'

// Why: the outermost ancestor of every browser <webview>. Parking it with `hidden` whenever
// the user leaves the workspace view also stops the guest compositing, which silently kills
// screencast frames for a phone or an agent driving that page.
export function TerminalWorkbenchContainer({
  isVisible,
  children,
  className
}: {
  isVisible: boolean
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  const retainBrowserGuestPaint = useAnyBrowserGuestNeedsPaint(!isVisible)
  return (
    <div
      className={cn(
        isVisible
          ? 'flex flex-1 min-w-0 min-h-0'
          : retainBrowserGuestPaint
            ? // Why: absolute keeps the invisible workbench out of the flex column so the
              // active page (Settings, Tasks, …) still gets the full content area.
              'absolute inset-0 flex opacity-0 pointer-events-none'
            : 'hidden flex-1 min-w-0 min-h-0',
        className
      )}
      // Why: a paintable-but-hidden workbench must stay unreachable by Tab / assistive tech.
      inert={!isVisible}
      aria-hidden={!isVisible}
      data-terminal-workbench-container=""
    >
      {children}
    </div>
  )
}
