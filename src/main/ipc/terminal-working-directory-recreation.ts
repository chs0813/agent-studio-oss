import { ipcMain } from 'electron'
import { mkdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, normalize, relative } from 'node:path'

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * Recreates a terminal's recorded working directory after it was deleted, so a historical Agent
 * can resume in place: provider transcripts are keyed by that path, so a different directory
 * would start an unrelated conversation. Only an absent, absolute path under the user's home or
 * the system temp directory is created; nothing that exists is touched.
 */
export async function recreateMissingTerminalWorkingDirectory(
  cwd: unknown,
  roots: readonly string[] = [homedir(), tmpdir(), '/private/tmp', '/tmp']
): Promise<{ created: boolean }> {
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.split(/[\\/]/).includes('..')) {
    throw new Error('A missing working directory must be an absolute path.')
  }
  const target = normalize(cwd)
  if (!roots.some((root) => isInside(normalize(root), target))) {
    throw new Error('Only a directory inside your home or the temporary folder can be recreated.')
  }
  const existing = await stat(target).catch(() => null)
  if (existing) {
    return { created: false }
  }
  await mkdir(target, { recursive: true })
  return { created: true }
}

export function registerTerminalWorkingDirectoryRecreationHandler(): void {
  ipcMain.removeHandler('pty:recreateMissingWorkingDirectory')
  ipcMain.handle('pty:recreateMissingWorkingDirectory', (_event, args: { cwd?: unknown }) =>
    recreateMissingTerminalWorkingDirectory(args?.cwd)
  )
}
