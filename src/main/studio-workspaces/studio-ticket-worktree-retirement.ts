import { stat } from 'node:fs/promises'
import { gitExecFileAsync } from '../git/runner'
import type { StudioTicketWorkspace } from '../../shared/studio-ticket'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'

type Git = (args: string[], cwd: string) => Promise<string>

const defaultGit: Git = async (args, cwd) => (await gitExecFileAsync(args, { cwd })).stdout

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function succeeds(git: Git, args: string[], cwd: string): Promise<boolean> {
  try {
    await git(args, cwd)
    return true
  } catch {
    return false
  }
}

/**
 * Whether an accepted ticket's isolated worktree may go: it is a local checkout that still
 * exists, holds no uncommitted or untracked change, and its HEAD is already contained in the
 * base branch (locally or on origin). Why every check must pass: removal deletes the checkout,
 * so anything not provably merged stays for a person to look at.
 */
export async function canRetireStudioTicketWorktree(
  ref: StudioTicketWorkspace,
  git: Git = defaultGit
): Promise<boolean> {
  const execution = ref.execution
  if (
    execution?.mode !== 'isolated_worktree' ||
    !execution.baseRef ||
    ref.hostId !== LOCAL_EXECUTION_HOST_ID ||
    !(await exists(ref.workspacePath))
  ) {
    return false
  }
  const cwd = ref.workspacePath
  try {
    if ((await git(['status', '--porcelain', '--untracked-files=normal'], cwd)).trim()) {
      return false
    }
    const head = (await git(['rev-parse', '--verify', 'HEAD'], cwd)).trim()
    if (!head) {
      return false
    }
    const base = execution.baseRef.replace(/^refs\/heads\//, '')
    for (const candidate of [`refs/heads/${base}`, `refs/remotes/origin/${base}`]) {
      if (await succeeds(git, ['merge-base', '--is-ancestor', head, candidate], cwd)) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}
