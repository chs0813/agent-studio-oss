import { useSyncExternalStore } from 'react'

/** Actions for the Agent open in the directory, offered from the right sidebar. */
export type AgentDirectorySelection = Readonly<{
  agentId: string
  title: string
  rename: (() => void) | null
  history: (() => void) | null
}>

let current: AgentDirectorySelection | null = null
const listeners = new Set<() => void>()

export function publishAgentDirectorySelection(next: AgentDirectorySelection | null): void {
  current = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentDirectorySelection(): AgentDirectorySelection | null {
  return useSyncExternalStore(subscribe, readAgentDirectorySelection)
}

export function readAgentDirectorySelection(): AgentDirectorySelection | null {
  return current
}
