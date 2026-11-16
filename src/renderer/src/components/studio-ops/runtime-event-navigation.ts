import { useSyncExternalStore } from 'react'

let selected: string | null = null
const listeners = new Set<() => void>()
export function selectRuntimeEvent(id: string): void {
  selected = id
  for (const listener of listeners) {
    listener()
  }
}
export const useSelectedRuntimeEvent = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => selected
  )
