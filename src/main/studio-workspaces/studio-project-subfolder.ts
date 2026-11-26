import { posix, win32 } from 'node:path'

function pathsFor(root: string) {
  return /^[A-Za-z]:[\\/]/.test(root) || root.startsWith('\\\\') ? win32 : posix
}

/**
 * The absolute folder a member works in when the lead points them at a subfolder of the
 * department project (for example one checkout per parallel task). A relative request is
 * taken from the project root; anything that leaves the project directory is refused.
 */
export function studioProjectSubfolder(root: string, requested: string): string | null {
  const paths = pathsFor(root)
  const base = paths.normalize(root)
  const target = paths.isAbsolute(requested)
    ? paths.normalize(requested)
    : paths.join(base, requested)
  const relative = paths.relative(base, target)
  if (relative === '..' || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative)) {
    return null
  }
  return relative === '' ? base : target.replace(/[\\/]+$/, '')
}

/** Whether a stored member directory sits inside the project directory (the root included). */
export function isStudioProjectSubfolder(root: string, workspacePath: string): boolean {
  return studioProjectSubfolder(root, workspacePath) === workspacePath
}

/**
 * Like {@link studioProjectSubfolder}, but also accepts a folder named through its real path
 * when the project was added through a symbolic link (or the other way round). The result
 * is spelled under the registered project path, so later registration checks still match.
 */
export async function resolveStudioProjectSubfolder(
  root: string,
  requested: string,
  realpath: ((path: string) => Promise<string>) | undefined
): Promise<string | null> {
  const direct = studioProjectSubfolder(root, requested)
  if (direct || !realpath) {
    return direct
  }
  const paths = pathsFor(root)
  const absolute = paths.isAbsolute(requested) ? requested : paths.join(root, requested)
  const [realRoot, realTarget] = await Promise.all([
    realpath(root).catch(() => null),
    realpath(absolute).catch(() => null)
  ])
  if (!realRoot || !realTarget) {
    return null
  }
  const inside = studioProjectSubfolder(realRoot, realTarget)
  return inside ? studioProjectSubfolder(root, paths.relative(realRoot, inside) || '.') : null
}
