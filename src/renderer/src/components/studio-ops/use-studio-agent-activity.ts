import { useSyncExternalStore } from 'react'
import type { StudioAgentActivitySnapshot } from '../../../../shared/studio-agent-activity'

const EMPTY: StudioAgentActivitySnapshot = { revision: -1, items: [], unavailable: true }
let snapshot = EMPTY
let generation = 0
let unsubscribe: (() => void) | null = null
const listeners = new Set<() => void>()
const publish = (next: StudioAgentActivitySnapshot) => {
  if (next.revision < snapshot.revision) {
    return
  }
  snapshot = next
  for (const listener of listeners) {
    listener()
  }
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.api?.studioAgentActivity
  if (!unsubscribe && api) {
    const current = generation
    unsubscribe = api.onChanged((next) => {
      if (current === generation) {
        publish(next)
      }
    })
    void api
      .getSnapshot()
      .then((next) => {
        if (current === generation) {
          publish(next)
        }
      })
      .catch(() => {
        if (current === generation) {
          publish({ ...snapshot, unavailable: true })
        }
      })
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      generation++
      unsubscribe?.()
      unsubscribe = null
      snapshot = EMPTY
    }
  }
}

export function useStudioAgentActivity(): StudioAgentActivitySnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY
  )
}
