import { useSyncExternalStore } from 'react'

export const NAVIGATION_RAIL_DEFAULT_WIDTH = 200
export const NAVIGATION_RAIL_MIN_WIDTH = 160
export const NAVIGATION_RAIL_MAX_WIDTH = 320
export const NAVIGATION_RAIL_COMPACT_WIDTH = 52
export const NAVIGATION_RAIL_COLLAPSE_THRESHOLD = 120

const WIDTH_STORAGE_KEY = 'agentStudio.navigationRailWidth'
const COMPACT_STORAGE_KEY = 'agentStudio.navigationRailCompact'

function clampExpanded(width: number): number {
  return Math.round(Math.min(NAVIGATION_RAIL_MAX_WIDTH, Math.max(NAVIGATION_RAIL_MIN_WIDTH, width)))
}

function readStoredExpandedWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY))
    return Number.isFinite(stored) && stored > 0
      ? clampExpanded(stored)
      : NAVIGATION_RAIL_DEFAULT_WIDTH
  } catch {
    return NAVIGATION_RAIL_DEFAULT_WIDTH
  }
}

function readStoredCompact(): boolean {
  try {
    return window.localStorage.getItem(COMPACT_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

let expandedWidth: number | null = null
let compactMode: boolean | null = null
const listeners = new Set<() => void>()

function ensureLoaded(): { expanded: number; compact: boolean } {
  expandedWidth ??= readStoredExpandedWidth()
  compactMode ??= readStoredCompact()
  return { expanded: expandedWidth, compact: compactMode }
}

function persistPreferences(persistWidth: boolean, persistCompact: boolean): void {
  try {
    if (persistWidth && expandedWidth !== null) {
      window.localStorage.setItem(WIDTH_STORAGE_KEY, String(expandedWidth))
    }
    if (persistCompact && compactMode !== null) {
      window.localStorage.setItem(COMPACT_STORAGE_KEY, compactMode ? '1' : '0')
    }
  } catch {
    // A blocked store only loses the preference on restart.
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function getNavigationRailExpandedWidth(): number {
  return ensureLoaded().expanded
}

export function isNavigationRailCompact(): boolean {
  return ensureLoaded().compact
}

/**
 * The navigation rail's effective width on this device. Why device-local storage rather than
 * synced UI state: it is a reading preference for this screen, and keeping it out of the shared
 * UI state keeps desktop, web and mobile from fighting over one number.
 */
export function getNavigationRailWidth(): number {
  const state = ensureLoaded()
  return state.compact ? NAVIGATION_RAIL_COMPACT_WIDTH : state.expanded
}

export function setNavigationRailCompact(compact: boolean, persist = true): void {
  ensureLoaded()
  compactMode = compact
  if (persist) {
    persistPreferences(false, true)
  }
  notify()
}

export function toggleNavigationRailCompact(): void {
  setNavigationRailCompact(!isNavigationRailCompact(), true)
}

export function setNavigationRailWidth(width: number, persist: boolean): void {
  const prev = ensureLoaded()
  if (width < NAVIGATION_RAIL_COLLAPSE_THRESHOLD) {
    compactMode = true
    if (persist) {
      persistPreferences(false, true)
    }
    notify()
    return
  }

  // Dragging back out past the collapse threshold restores the previous expanded width
  // instead of pinning the rail at the minimum width.
  if (prev.compact && width <= prev.expanded) {
    compactMode = false
    if (persist) {
      persistPreferences(true, true)
    }
    notify()
    return
  }

  compactMode = false
  expandedWidth = clampExpanded(width)
  if (persist) {
    persistPreferences(true, true)
  }
  notify()
}

export function resetNavigationRailToDefault(): void {
  expandedWidth = NAVIGATION_RAIL_DEFAULT_WIDTH
  compactMode = false
  persistPreferences(true, true)
  notify()
}

/** Test-only helper to simulate a cold restart reading from localStorage. */
export function resetNavigationRailStateForTests(): void {
  expandedWidth = null
  compactMode = null
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNavigationRailWidth(): number {
  return useSyncExternalStore(subscribe, getNavigationRailWidth, getNavigationRailWidth)
}

export function useNavigationRailCompact(): boolean {
  return useSyncExternalStore(subscribe, isNavigationRailCompact, isNavigationRailCompact)
}
