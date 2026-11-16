import { useSyncExternalStore } from 'react'

/**
 * Workspaces whose project files should cover their open tabs. Why: opening a project from the
 * sidebar should show its files even when an old idle terminal is still open in it; the request
 * ends as soon as the person picks a tab, opens a file or starts a terminal.
 */
const requested = new Set<string>()
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function showProjectHome(worktreeId: string): void {
  if (!requested.has(worktreeId)) {
    requested.add(worktreeId)
    emit()
  }
}

export function hideProjectHome(worktreeId: string): void {
  if (requested.delete(worktreeId)) {
    emit()
  }
}

export function useProjectHomeRequested(worktreeId: string): boolean {
  return useSyncExternalStore(subscribe, () => requested.has(worktreeId))
}
