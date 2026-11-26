import {
  isBrowserPageMobileDriven,
  onBrowserDriverChange,
  useBrowserMobileDriverForAny
} from '../../../lib/pane-manager/browser-mobile-driver-state'
import {
  isBrowserPageRemotelyViewed,
  onBrowserRemoteViewerChange,
  useBrowserRemoteViewerForAny
} from '../../../lib/pane-manager/browser-remote-viewer-state'
import {
  isBrowserAutomationVisible,
  onBrowserAutomationVisibilityChange,
  useBrowserAutomationVisibilityForAny
} from './browser-automation-visibility'

// Why: a page no surface shows must keep painting while an agent, a phone or a paired client is
// watching it. The page layer parks such a page instead of hiding it, and guest eviction vetoes
// it; both ask this one predicate so a new signal reaches every decision at once.

type BrowserTabPageIdSource = {
  id: string
  activePageId?: string | null
  pageIds?: readonly string[] | null
}

// Why: a stable identity keeps the disabled branch from re-running downstream shallow compares.
const NO_BROWSER_PAGE_IDS: readonly string[] = []

export function collectBrowserPageIds(
  tabs: readonly BrowserTabPageIdSource[] | null | undefined
): readonly string[] {
  // Why the early return: no browser tabs is the common case, and this runs on every store write.
  if (!tabs || tabs.length === 0) {
    return NO_BROWSER_PAGE_IDS
  }
  return tabs.flatMap((tab) =>
    tab.pageIds && tab.pageIds.length > 0 ? tab.pageIds : [tab.activePageId ?? tab.id]
  )
}

export function useBrowserGuestPaintRetention(browserPageIds: readonly string[]): boolean {
  const hasAutomationVisibleBrowser = useBrowserAutomationVisibilityForAny(browserPageIds)
  const hasMobileDrivenBrowser = useBrowserMobileDriverForAny(browserPageIds)
  const hasRemotelyViewedBrowser = useBrowserRemoteViewerForAny(browserPageIds)
  return hasAutomationVisibleBrowser || hasMobileDrivenBrowser || hasRemotelyViewedBrowser
}

// Why one exported predicate rather than the same OR-list at each site: a hand-rolled copy stays
// green when a term is added — nothing typechecks a site that never names the new signal — and the
// remote-viewer term reached the panes while four copies in Terminal.tsx still had three terms.
// browser-guest-retention-site-census.test.ts holds the sites to this function.
export function browserPageNeedsPaintRetention(browserPageId: string): boolean {
  return (
    isBrowserAutomationVisible(browserPageId) ||
    isBrowserPageMobileDriven(browserPageId) ||
    isBrowserPageRemotelyViewed(browserPageId)
  )
}

/** Fires whenever any retention term flips, for callers that cache a retention decision. */
export function onBrowserGuestPaintRetentionChange(listener: () => void): () => void {
  const removeListeners = [
    onBrowserAutomationVisibilityChange(listener),
    onBrowserDriverChange(listener),
    onBrowserRemoteViewerChange(listener)
  ]
  return () => {
    for (const removeListener of removeListeners) {
      removeListener()
    }
  }
}
