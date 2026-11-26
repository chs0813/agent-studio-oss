import { realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const CACHE_LIMIT = 500
const cache = new Map<string, string>()

function realpathOf(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    // A folder that does not exist yet: canonicalize the nearest existing parent.
    const parent = dirname(path)
    return parent === path ? path : join(realpathOf(parent), basename(path))
  }
}

/**
 * The folder a session really works in, with symlinks resolved. Why: 11-18 a project folder was
 * opened both as `…/volumes-kingston` and as the real `…/项目/永安检测` it links to; the folder
 * lock compared the two spellings, saw different folders and let two Agents write in parallel.
 */
export function canonicalNativeChatFolder(path: string): string {
  const absolute = resolve(path)
  const cached = cache.get(absolute)
  if (cached !== undefined) {
    return cached
  }
  let real: string
  try {
    real = realpathSync.native(absolute)
  } catch {
    // Not created yet (or not on this machine): resolve what exists, and look again next time.
    return realpathOf(absolute)
  }
  if (cache.size >= CACHE_LIMIT) {
    cache.clear()
  }
  cache.set(absolute, real)
  return real
}
