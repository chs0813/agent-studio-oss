import { useSyncExternalStore } from 'react'

/** Pane sizes the operator dragged in the Easel workbench, kept per device. */
export type EaselWorkbenchLayout = { menu: number; library: number; params: number }

const STORAGE_KEY = 'studio.easelWorkbenchLayout'
const DEFAULTS: EaselWorkbenchLayout = { menu: 176, library: 288, params: 288 }
const LIMITS: Record<keyof EaselWorkbenchLayout, [number, number]> = {
  menu: [128, 360],
  library: [192, 560],
  params: [160, 720]
}
const listeners = new Set<() => void>()
let current = read()

function read(): EaselWorkbenchLayout {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null')
    if (raw && typeof raw === 'object') {
      return {
        menu: clamp('menu', Number(raw.menu)),
        library: clamp('library', Number(raw.library)),
        params: clamp('params', Number(raw.params))
      }
    }
  } catch {
    // Unreadable storage falls back to defaults; the layout is a convenience only.
  }
  return DEFAULTS
}

function clamp(key: keyof EaselWorkbenchLayout, value: number): number {
  const [min, max] = LIMITS[key]
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : DEFAULTS[key]
}

export function resizeEaselWorkbench(key: keyof EaselWorkbenchLayout, value: number): void {
  const next = { ...current, [key]: clamp(key, value) }
  if (next[key] === current[key]) {
    return
  }
  current = next
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {
    // Persisting is best effort.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useEaselWorkbenchLayout(): EaselWorkbenchLayout {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
    () => DEFAULTS
  )
}

export function easelGridStyle(layout: EaselWorkbenchLayout): { gridTemplateColumns: string } {
  return { gridTemplateColumns: `${layout.menu}px minmax(0,1fr) ${layout.library}px` }
}
