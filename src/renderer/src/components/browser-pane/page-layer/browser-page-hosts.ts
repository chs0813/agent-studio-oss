import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react'

// Why: every browser page lives once, in the app-level page layer, and is never reparented
// (Electron destroys a <webview> guest on reparent). A surface that wants to show a page —
// the workspace tab group, the floating panel, the chat side panel — is only a "host": a
// rect the page is aligned to with CSS anchor positioning. A page no visible host shows is
// parked at a desktop size and keeps painting, so an agent can keep driving it.

export type BrowserPageHostKind = 'chat-panel' | 'floating'

export type BrowserPageHostClaim = {
  hostId: string
  kind: BrowserPageHostKind
  anchorName: string
  browserTabId: string
}

/** The size a page no surface shows is rendered at, like AGY parking a hidden view. */
export const BROWSER_PAGE_PARK_SIZE = { width: 1280, height: 800 } as const

// Higher wins when two hosts claim one page at the same time.
const HOST_PRIORITY: Record<BrowserPageHostKind, number> = { 'chat-panel': 2, floating: 1 }

const claims = new Map<string, BrowserPageHostClaim>()
const visibleWorktreeSurfaces = new Set<string>()
let workbenchVisible = true
let version = 0
const listeners = new Set<() => void>()

function emit(): void {
  version += 1
  for (const listener of listeners) {
    listener()
  }
}

function readVersion(): number {
  return version
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function browserPageHostAnchorName(hostId: string): string {
  return `--orca-browser-page-host-${hostId}`
}

export function setBrowserPageHostClaim(
  hostId: string,
  claim: Omit<BrowserPageHostClaim, 'hostId' | 'anchorName'> | null
): void {
  const current = claims.get(hostId)
  if (!claim) {
    if (current) {
      claims.delete(hostId)
      emit()
    }
    return
  }
  if (current && current.kind === claim.kind && current.browserTabId === claim.browserTabId) {
    return
  }
  claims.set(hostId, { ...claim, hostId, anchorName: browserPageHostAnchorName(hostId) })
  emit()
}

export function getBrowserPageHostClaim(browserTabId: string): BrowserPageHostClaim | null {
  let best: BrowserPageHostClaim | null = null
  for (const claim of claims.values()) {
    if (claim.browserTabId !== browserTabId) {
      continue
    }
    if (!best || HOST_PRIORITY[claim.kind] > HOST_PRIORITY[best.kind]) {
      best = claim
    }
  }
  return best
}

export function useBrowserPageHostClaim(browserTabId: string): BrowserPageHostClaim | null {
  useSyncExternalStore(subscribe, readVersion, readVersion)
  return getBrowserPageHostClaim(browserTabId)
}

/**
 * Claims `browserTabId` for the host while it is mounted and the id is set. Returns the
 * style that names the host element as the page's anchor.
 */
export function useBrowserPageHost(
  hostId: string,
  kind: BrowserPageHostKind,
  browserTabId: string | null
): { anchorStyle: React.CSSProperties; owner: BrowserPageHostClaim | null } {
  useLayoutEffect(() => {
    setBrowserPageHostClaim(hostId, browserTabId ? { kind, browserTabId } : null)
  }, [hostId, kind, browserTabId])
  useLayoutEffect(() => () => setBrowserPageHostClaim(hostId, null), [hostId])
  useSyncExternalStore(subscribe, readVersion, readVersion)
  const owner = browserTabId ? getBrowserPageHostClaim(browserTabId) : null
  return {
    anchorStyle: { anchorName: browserPageHostAnchorName(hostId) } as React.CSSProperties,
    owner
  }
}

// The workspace host: a tab group body inside a visible worktree of a visible workbench.

export function setBrowserWorkbenchVisible(visible: boolean): void {
  if (workbenchVisible !== visible) {
    workbenchVisible = visible
    emit()
  }
}

export function setBrowserWorktreeSurfaceVisible(worktreeId: string, visible: boolean): void {
  if (visibleWorktreeSurfaces.has(worktreeId) === visible) {
    return
  }
  if (visible) {
    visibleWorktreeSurfaces.add(worktreeId)
  } else {
    visibleWorktreeSurfaces.delete(worktreeId)
  }
  emit()
}

export type BrowserWorktreeHostVisibility = {
  /** The worktree is the one shown in the workspace (even while the workbench is hidden). */
  worktreeActive: boolean
  /** Its tab group bodies are on screen, so a page may be aligned to one. */
  groupsVisible: boolean
}

export function useBrowserWorktreeHostVisibility(
  worktreeId: string
): BrowserWorktreeHostVisibility {
  const snapshot = useCallback(
    () => (visibleWorktreeSurfaces.has(worktreeId) ? 1 : 0) + (workbenchVisible ? 2 : 0),
    [worktreeId]
  )
  // Why the same snapshot on the server: there is no SSR, and static test renders read it.
  const bits = useSyncExternalStore(subscribe, snapshot, snapshot)
  const worktreeActive = (bits & 1) === 1
  return { worktreeActive, groupsVisible: worktreeActive && (bits & 2) === 2 }
}

/** Keeps a surface's visibility published while it is mounted. */
export function useReportBrowserWorktreeSurfaceVisible(worktreeId: string, visible: boolean): void {
  useLayoutEffect(() => {
    setBrowserWorktreeSurfaceVisible(worktreeId, visible)
  }, [worktreeId, visible])
  useLayoutEffect(() => () => setBrowserWorktreeSurfaceVisible(worktreeId, false), [worktreeId])
}

export function useReportBrowserWorkbenchVisible(visible: boolean): void {
  useLayoutEffect(() => {
    setBrowserWorkbenchVisible(visible)
  }, [visible])
  useLayoutEffect(() => () => setBrowserWorkbenchVisible(false), [])
}

export function resetBrowserPageHostsForTests(): void {
  claims.clear()
  visibleWorktreeSurfaces.clear()
  workbenchVisible = true
  emit()
}
