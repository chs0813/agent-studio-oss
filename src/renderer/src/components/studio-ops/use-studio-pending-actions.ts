import { useSyncExternalStore } from 'react'
import {
  applyStudioPendingActionsUpdate,
  type StudioPendingActionsSnapshot,
  type StudioPendingActionsUpdate
} from '../../../../shared/studio-pending-actions'

type View = StudioPendingActionsSnapshot & { loadFailed?: true }
const EMPTY: View = { revision: 0, items: [], unavailableSources: [] }
let snapshot = EMPTY
let generation = 0
let pending: Promise<void> | null = null
let buffered: StudioPendingActionsUpdate[] = []
let unsubscribePush: (() => void) | null = null
const listeners = new Set<() => void>()
const publish = () => {
  for (const listener of listeners) {
    listener()
  }
}

export function refreshStudioPendingActions(): Promise<void> {
  if (pending) {
    return pending
  }
  const api = window.api?.studioPendingActions
  if (!api) {
    return Promise.resolve()
  }
  const current = generation
  let resync = false
  pending = (async () => {
    try {
      const next = await api.getSnapshot()
      if (current !== generation) {
        return
      }
      snapshot = next
      for (const update of buffered.splice(0)) {
        const merged = applyStudioPendingActionsUpdate(snapshot, update)
        if (!merged) {
          resync = true
          break
        }
        snapshot = merged
      }
    } catch {
      if (current === generation) {
        snapshot = { ...snapshot, loadFailed: true }
      }
    }
    if (current === generation) {
      publish()
    }
  })().finally(() => {
    if (current === generation) {
      pending = null
      if (resync) {
        void refreshStudioPendingActions()
      }
    }
  })
  return pending
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const api = window.api?.studioPendingActions
  if (!unsubscribePush && api) {
    unsubscribePush = api.onChanged((update) => {
      if (pending) {
        buffered.push(update)
        return
      }
      const merged = applyStudioPendingActionsUpdate(snapshot, update)
      if (!merged) {
        buffered.push(update)
        void refreshStudioPendingActions()
      } else if (merged !== snapshot) {
        snapshot = merged
        publish()
      }
    })
    void refreshStudioPendingActions()
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      generation++
      unsubscribePush?.()
      unsubscribePush = null
      pending = null
      buffered = []
      snapshot = EMPTY
    }
  }
}

export function useStudioPendingActions(): View {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY
  )
}
export function getStudioPendingActionsSnapshot(): View {
  return snapshot
}
