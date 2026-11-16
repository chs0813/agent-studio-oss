import { useSyncExternalStore } from 'react'

export const NAVIGATION_RAIL_DEFAULT_WIDTH = 200
export const NAVIGATION_RAIL_MIN_WIDTH = 160
export const NAVIGATION_RAIL_MAX_WIDTH = 320
const STORAGE_KEY = 'agentStudio.navigationRailWidth'

function clamp(width: number): number {
  return Math.round(Math.min(NAVIGATION_RAIL_MAX_WIDTH, Math.max(NAVIGATION_RAIL_MIN_WIDTH, width)))
}

function readStored(): number {
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY))
    return Number.isFinite(stored) && stored > 0 ? clamp(stored) : NAVIGATION_RAIL_DEFAULT_WIDTH
  } catch {
    return NAVIGATION_RAIL_DEFAULT_WIDTH
  }
}

let current: number | null = null
const listeners = new Set<() => void>()

/**
 * The navigation rail's width on this device. Why device-local storage rather than synced UI
 * state: it is a reading preference for this screen, and keeping it out of the shared UI state
 * keeps desktop, web and mobile from fighting over one number.
 */
export function getNavigationRailWidth(): number {
  current ??= readStored()
  return current
}

export function setNavigationRailWidth(width: number, persist: boolean): void {
  current = clamp(width)
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(current))
    } catch {
      // A blocked store only loses the preference on restart.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNavigationRailWidth(): number {
  return useSyncExternalStore(subscribe, getNavigationRailWidth, getNavigationRailWidth)
}
