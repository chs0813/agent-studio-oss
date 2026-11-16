/**
 * Vitest global teardown — runs once after the entire test suite exits.
 *
 * Why: Vitest workers share the same Node.js process as the host, so the
 * standard `afterAll`/`afterEach` hooks in individual test files are
 * insufficient — a worker that fails to clean up its child processes leaves
 * them alive when the worker itself exits, and the host process hangs waiting
 * for those orphans to terminate.
 *
 * This module kills the two categories of long-lived child processes that
 * Vitest workers spawn:
 *
 * 1. `@parcel/watcher` child processes (forked via `ELECTRON_RUN_AS_NODE` from
 *    `parcel-watcher-process-entry.ts`). These run the native watcher module
 *    with a deadlock-detecting canary.  They are cleaned up by
 *    `disposeWatcherProcess()` which sends SIGTERM then SIGKILL after the
 *    hard-kill deadline.
 *
 * 2. `node-pty` PTY processes (spawned by `LocalPtyProvider`).  The PTY
 *    provider has a `killAll()` method that SIGTERM every known PTY, clears
 *    listeners, and destroys the NAPI handles.  We type-narrow via
 *    `instanceof LocalPtyProvider` since `getLocalPtyProvider()` returns the
 *    `IPtyProvider` interface which does not expose `killAll()`.
 *
 * Without this teardown the host process blocks indefinitely on the pipe reads
 * from these orphaned children, causing `pnpm test` to stop producing output
 * mid-suite (confirmed: parcel watcher canary starvation messages + PTY
 * force-kill failures appear in logs from partially-completed runs).
 */

import { disposeWatcherProcess } from '../src/main/ipc/parcel-watcher-process'
import { getLocalPtyProvider } from '../src/main/ipc/pty'
import { LocalPtyProvider } from '../src/main/providers/local-pty-provider'

const CLEANUP_TIMEOUT_MS = 5_000

async function withTimeout<T>(label: string, promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(`[vitest-global-teardown] ${label} timed out after ${CLEANUP_TIMEOUT_MS}ms`)
          ),
        CLEANUP_TIMEOUT_MS
      )
    )
  ])
}

export default async function globalTeardown(): Promise<void> {
  // Kill parcel watcher child processes first — they are lightweight and
  // independent of the PTY layer.
  try {
    await withTimeout('disposeWatcherProcess', Promise.resolve(disposeWatcherProcess()))
  } catch (err) {
    console.error('[vitest-global-teardown] disposeWatcherProcess threw:', err)
  }

  // Kill any live node-pty PTYs.  Type-narrow to the concrete class since
  // `killAll()` is not part of the IPtyProvider interface.
  const provider = getLocalPtyProvider()
  if (provider instanceof LocalPtyProvider) {
    try {
      await withTimeout('LocalPtyProvider.killAll', Promise.resolve(provider.killAll()))
    } catch (err) {
      console.error('[vitest-global-teardown] LocalPtyProvider.killAll threw:', err)
    }
  }
}
