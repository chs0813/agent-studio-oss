import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import {
  clearLegacyArchivedAgentSessions,
  loadLegacyArchivedAgentSessions
} from '../sessions/agent-session-archive'

const EMPTY: ReadonlySet<string> = new Set()

let keys: ReadonlySet<string> = EMPTY
let unsubscribeChanges: (() => void) | null = null
const listeners = new Set<() => void>()

function publish(next: readonly string[]): void {
  keys = new Set(next)
  for (const listener of listeners) {
    listener()
  }
}

async function load(): Promise<void> {
  const bridge = window.api?.conversationArchive
  if (!bridge) {
    return
  }
  try {
    // Why here: the first read after the move carries the choices the old build kept per browser.
    const legacy = loadLegacyArchivedAgentSessions()
    if (legacy.length > 0) {
      publish(await bridge.setArchived({ keys: legacy.slice(0, 500), archived: true }))
      clearLegacyArchivedAgentSessions()
      return
    }
    publish(await bridge.list())
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const bridge = window.api?.conversationArchive
  if (!unsubscribeChanges && bridge) {
    unsubscribeChanges = bridge.onChanged(() => void load())
    void load()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      unsubscribeChanges?.()
      unsubscribeChanges = null
    }
  }
}

/** The archived conversation keys every agent system's list reads; owned by the main process. */
export function useConversationArchiveKeys(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => keys)
}

export async function setConversationsArchived(
  changed: readonly string[],
  archived: boolean
): Promise<void> {
  if (changed.length === 0) {
    return
  }
  const bridge = window.api?.conversationArchive
  if (!bridge) {
    // No main process behind this surface (tests, embeds): keep the choice for this view only.
    const next = new Set(keys)
    for (const key of changed) {
      if (archived) {
        next.add(key)
      } else {
        next.delete(key)
      }
    }
    publish([...next])
    return
  }
  publish(await bridge.setArchived({ keys: [...changed].slice(0, 500), archived }))
}
