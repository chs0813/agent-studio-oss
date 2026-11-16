import { useSyncExternalStore } from 'react'

/**
 * Model ids the provider refused for this account's plan (such as Fable needing usage
 * credits). The picker labels them so nobody picks one and waits for a failure. Keyed by the
 * model id alone: provider model ids do not overlap (`fable`, `gpt-…`, `grok-…`).
 * Why browser storage: it is a per-device hint, not durable state; the next refusal rebuilds
 * it if lost. The mark only labels the choice; it never blocks picking the model.
 */
const STORAGE_KEY = 'agentStudio.nativeChat.unavailableModels'
const listeners = new Set<() => void>()
let marked: ReadonlySet<string> = load()

function load(): ReadonlySet<string> {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

export function markNativeChatModelUnavailable(model: string): void {
  if (marked.has(model)) {
    return
  }
  marked = new Set([...marked, model])
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify([...marked]))
  } catch {
    // A blocked storage only loses the hint across restarts.
  }
  listeners.forEach((listener) => listener())
}

export function useNativeChatUnavailableModels(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => marked
  )
}
