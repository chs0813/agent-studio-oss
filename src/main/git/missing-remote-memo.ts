import { readLocalGitConfigSignature } from '../github/local-git-config-signature'

/**
 * Why: every forge integration (GitHub, GitLab, Bitbucket, …) keeps its own cache of what a
 * remote means and lets "no such remote" expire after a few minutes, so a repo with no `origin`
 * or `upstream` was asked again by each of them in turn — thousands of failed `git remote get-url`
 * spawns a day across a handful of local projects. Whether a remote exists is fixed by the repo's
 * Git config, so one shared answer keyed by that config's signature is exact: editing the remotes
 * changes the signature and the next probe asks Git again.
 *
 * Host repos only: SSH and WSL configs are not readable from here, and an unreadable signature
 * means no memo.
 */
const MAX_ENTRIES = 512
const missing = new Map<string, string>()

function key(repoPath: string, remoteName: string): string {
  return `${repoPath}\0${remoteName}`
}

export async function missingRemoteSignature(
  repoPath: string,
  remoteName: string
): Promise<{ known: boolean; signature: string | undefined }> {
  const signature = await readLocalGitConfigSignature({ repoPath })
  const known = signature !== undefined && missing.get(key(repoPath, remoteName)) === signature
  return { known, signature }
}

export function rememberMissingRemote(
  repoPath: string,
  remoteName: string,
  signature: string | undefined
): void {
  if (signature === undefined) {
    return
  }
  const entry = key(repoPath, remoteName)
  missing.delete(entry)
  missing.set(entry, signature)
  while (missing.size > MAX_ENTRIES) {
    const oldest = missing.keys().next().value
    if (oldest === undefined) {
      return
    }
    missing.delete(oldest)
  }
}

export function forgetMissingRemote(repoPath: string, remoteName: string): void {
  missing.delete(key(repoPath, remoteName))
}

/** The error Git itself gives, so callers that tell a missing remote from a failed read still do. */
export function missingRemoteError(remoteName: string): Error {
  return Object.assign(new Error(`error: No such remote '${remoteName}'`), {
    stderr: `error: No such remote '${remoteName}'\n`,
    code: 2
  })
}

export function __resetMissingRemoteMemoForTests(): void {
  missing.clear()
}
