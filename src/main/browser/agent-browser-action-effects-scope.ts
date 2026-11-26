import { AsyncLocalStorage } from 'node:async_hooks'

// Why: only an agent's browser RPC wants effects; the bridge reads this where the command is queued
// (not where it runs), because a queued command runs under whichever caller ran the one ahead of it.
const scope = new AsyncLocalStorage<true>()

/** Marks the browser commands this call queues as agent actions whose effects get reported. */
export function runReportingActionEffects<T>(run: () => T): T {
  return scope.run(true, run)
}

export function isReportingActionEffects(): boolean {
  return scope.getStore() === true
}
