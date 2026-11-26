import type React from 'react'
import { cn } from '@/lib/utils'
import { useBrowserPageHost, type BrowserPageHostKind } from './browser-page-hosts'

/**
 * A rect that shows one browser page. The page itself lives in the app-level page layer and
 * is aligned onto this element; nothing is mounted here, so switching hosts never reloads it.
 */
export function BrowserPageHost({
  hostId,
  kind,
  browserTabId,
  className,
  elsewhere
}: {
  hostId: string
  kind: BrowserPageHostKind
  /** The page to show, or null to release it. */
  browserTabId: string | null
  className?: string
  /** Shown when a higher-priority host is showing this page right now. */
  elsewhere?: React.ReactNode
}): React.JSX.Element {
  const { anchorStyle, owner } = useBrowserPageHost(hostId, kind, browserTabId)
  const shownElsewhere = owner !== null && owner.hostId !== hostId
  return (
    <div
      style={anchorStyle}
      className={cn('relative flex min-h-0 min-w-0 flex-1', className)}
      data-browser-page-host={hostId}
    >
      {shownElsewhere ? elsewhere : null}
    </div>
  )
}
