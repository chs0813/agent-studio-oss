import { resolve } from 'node:path'

/**
 * A read-only comparison, not a check that blocks anything. When the provider reports the
 * directory a Room session runs in and the Agent's workspace has since moved elsewhere, the old
 * directory is returned so the operator can see the session was kept from before the move.
 * Either side unknown means nothing to say: a missing report is not a difference.
 */
export function sessionDirectoryKept(
  sessionDirectory: string | undefined,
  workspacePath: string | null | undefined
): string | undefined {
  if (!sessionDirectory || !workspacePath) {
    return undefined
  }
  const same = resolve(sessionDirectory) === resolve(workspacePath)
  return same ? undefined : sessionDirectory
}
