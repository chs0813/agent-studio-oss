/**
 * "Is this handle a live orchestration identity?" — answered without `terminal.show`'s writable
 * pane payload, so CLI sender validation reads a handle and a boolean and nothing else.
 *
 * The check is EXACTLY `terminal.show`'s liveness test, `getLiveLeafForHandle` included, so its
 * `rendererGraphEpoch` re-check still runs: a long-lived shell keeps a stale `ORCA_TERMINAL_HANDLE`
 * across a window reload, and a cheaper probe that skipped it would pass handles that fail today.
 */

export type RuntimeTerminalIdentity = {
  handle: string
  live: boolean
}

/** The one error code that means "not live" rather than "could not look". */
export const TERMINAL_HANDLE_STALE_ERROR = 'terminal_handle_stale'

export type TerminalIdentityProbes = {
  hasLivePty: () => boolean
  /** Today's leaf check; throws `terminal_handle_stale` for a stale or reloaded handle. */
  assertLiveLeaf: () => void
}

export function resolveTerminalIdentityFromProbes(
  handle: string,
  probes: TerminalIdentityProbes
): RuntimeTerminalIdentity {
  if (probes.hasLivePty()) {
    return { handle, live: true }
  }
  try {
    probes.assertLiveLeaf()
    return { handle, live: true }
  } catch (error) {
    if (error instanceof Error && error.message === TERMINAL_HANDLE_STALE_ERROR) {
      return { handle, live: false }
    }
    // Anything else — a graph that is not ready yet — is "could not look", and must propagate
    // exactly as it does through `terminal.show` today rather than being read as a dead handle.
    throw error
  }
}
