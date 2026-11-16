import { link, lstat, mkdir, realpath, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'

// shortcut: original WorkBuddy 5.7.6 PathUtils codec; revalidate alongside the pinned owner.
function projectDirectory(providerHome: string, cwd: string): string {
  const name = cwd
    .replace(/[/\\:]/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-')
  if (Buffer.byteLength(name, 'utf8') <= 255) {
    return join(providerHome, 'projects', name)
  }
  let hash = 5381
  for (const byte of Buffer.from(name)) {
    hash = (hash * 33) ^ byte
  }
  let prefix = ''
  for (const point of name) {
    if (Buffer.byteLength(prefix + point, 'utf8') > 180) {
      break
    }
    prefix += point
  }
  return join(providerHome, 'projects', `${prefix}-${(hash >>> 0).toString(36)}`)
}

async function entry(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

/** Move the original store without rewriting records or replacing another conversation. */
export async function moveWorkBuddyWorkspaceHistory(
  providerHome: string,
  sessionId: string,
  previousCwd: string,
  cwd: string
): Promise<void> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_:.-]*$/.test(sessionId)) {
    throw new Error('workbuddy_session_id_invalid')
  }
  const source = projectDirectory(providerHome, previousCwd)
  const target = projectDirectory(providerHome, await realpath(cwd))
  if (source === target) {
    return
  }
  const files: string[] = []
  for (const name of [`${sessionId}.jsonl`, `${sessionId}.meta.json`, sessionId]) {
    const original = await entry(join(source, name))
    if (!original) {
      continue
    }
    if (original.isSymbolicLink() || (!original.isFile() && !original.isDirectory())) {
      throw new Error('workbuddy_history_source_invalid')
    }
    if (await entry(join(target, name))) {
      throw new Error('workbuddy_history_target_exists')
    }
    files.push(name)
  }
  if (!files.length) {
    return
  }
  await mkdir(target, { recursive: true })
  const moved: string[] = []
  try {
    for (const name of files) {
      const from = join(source, name)
      const to = join(target, name)
      if ((await lstat(from)).isFile()) {
        await link(from, to)
        try {
          await unlink(from)
        } catch (error) {
          await unlink(to)
          throw error
        }
      } else {
        await rename(from, to)
      }
      moved.push(name)
    }
  } catch (error) {
    for (let index = moved.length - 1; index >= 0; index--) {
      const name = moved[index]
      await rename(join(target, name), join(source, name))
    }
    throw error
  }
}
