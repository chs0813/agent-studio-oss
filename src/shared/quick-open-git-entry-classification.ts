import { shouldIncludeQuickOpenPath, shouldExcludeQuickOpenRelPath } from './quick-open-filter'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'

export type QuickOpenGitEntryKind = 'keep' | 'fill-nested-repo' | 'drop-placeholder'

export type QuickOpenGitLsFilesEntry = {
  path: string
  isGitlink: boolean
  isUntrackedDir: boolean
}

const GIT_LS_FILES_STAGE_ENTRY = /^([0-7]{6}) [0-9a-f]{40,64} [0-3]\t/

export function parseQuickOpenGitLsFilesEntry(entry: string): QuickOpenGitLsFilesEntry {
  const match = GIT_LS_FILES_STAGE_ENTRY.exec(entry)
  if (match) {
    return {
      path: entry.slice(match[0].length),
      isGitlink: match[1] === '160000',
      isUntrackedDir: false
    }
  }
  return {
    path: entry,
    isGitlink: false,
    isUntrackedDir: entry.endsWith('/')
  }
}

function joinQuickOpenRootPath(rootPath: string, relPath: string): string {
  return join(rootPath, ...relPath.split('/').filter(Boolean))
}

async function hasGitEntry(absPath: string): Promise<boolean> {
  try {
    const stat = await lstat(join(absPath, '.git'))
    return stat.isDirectory() || stat.isFile()
  } catch {
    return false
  }
}

export async function classifyQuickOpenGitEntry(
  rootPath: string,
  entry: string
): Promise<{ kind: QuickOpenGitEntryKind; relPath: string }> {
  const parsed = parseQuickOpenGitLsFilesEntry(entry)
  const relPath = parsed.path.replace(/\/+$/, '')
  if (!relPath) {
    return { kind: 'drop-placeholder', relPath }
  }
  if (!parsed.isGitlink && !parsed.isUntrackedDir) {
    return { kind: 'keep', relPath }
  }

  let stat
  try {
    stat = await lstat(joinQuickOpenRootPath(rootPath, relPath))
  } catch {
    return { kind: 'drop-placeholder', relPath }
  }
  if (!stat.isDirectory()) {
    return { kind: 'drop-placeholder', relPath }
  }
  return (await hasGitEntry(joinQuickOpenRootPath(rootPath, relPath)))
    ? { kind: 'fill-nested-repo', relPath }
    : { kind: 'drop-placeholder', relPath }
}

export function createQuickOpenGitPathCollector(
  excludePathPrefixes: readonly string[],
  maxResults?: number
) {
  const gitPaths = new Set<string>()
  const directoryPaths = new Set<string>()
  const directFileCandidates = new Set<string>()
  const processPath = (path: string): boolean => {
    if (!path) {
      return false
    }
    if (path.endsWith('/')) {
      directoryPaths.add(path)
    } else {
      gitPaths.add(path)
      if (maxResults !== undefined) {
        // Why: this duplicate classification exists only to stop bounded
        // scans; unbounded scans must not retain a second repo-sized set.
        const parsed = parseQuickOpenGitLsFilesEntry(path)
        const relPath = parsed.path.replace(/\/+$/, '')
        if (
          !parsed.isGitlink &&
          !parsed.isUntrackedDir &&
          shouldIncludeQuickOpenPath(relPath) &&
          !shouldExcludeQuickOpenRelPath(relPath, excludePathPrefixes)
        ) {
          directFileCandidates.add(relPath)
        }
      }
    }
    // Why: collapsed directories and gitlinks may be discarded during the
    // later filesystem classification, so they cannot consume the stop cap.
    return maxResults !== undefined && directFileCandidates.size >= maxResults
  }
  return { gitPaths, directoryPaths, directFileCandidates, processPath }
}
