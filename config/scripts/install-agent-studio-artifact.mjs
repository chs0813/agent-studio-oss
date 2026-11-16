import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  readlinkSync,
  statSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isDuplicateAgentStudioApplicationName } from './install-agent-studio-rollback.mjs'

export function findBuiltApp(root) {
  const candidates = []
  for (const directory of ['dist/mac-arm64', 'dist/mac', 'dist']) {
    const path = join(root, directory)
    if (!existsSync(path)) {
      continue
    }
    for (const name of readdirSync(path)) {
      if (name !== 'Agent Studio.app' && name !== 'Orca.app') {
        continue
      }
      const app = join(path, name)
      if (existsSync(join(app, 'Contents', 'MacOS'))) {
        candidates.push({ path: app, mtime: statSync(app).mtimeMs })
      }
    }
  }
  candidates.sort((left, right) => right.mtime - left.mtime)
  if (!candidates[0]) {
    throw new Error('没有找到当前构建的 Agent Studio.app/Orca.app，请先执行 pnpm run build:mac')
  }
  return candidates[0].path
}

export function installationApplicationPaths(directory) {
  return [
    join(directory, 'Agent Studio.app'),
    ...readdirSync(directory)
      .filter(isDuplicateAgentStudioApplicationName)
      .map((name) => join(directory, name))
      .filter(existsSync)
  ]
}

export function installationUserDataPaths() {
  const directory = join(homedir(), 'Library', 'Application Support')
  return ['agent-studio', 'orca'].map((name) => join(directory, name)).filter(existsSync)
}

/** Freeze the payload ditto copies, including unpacked native files and framework symlinks. */
export function hashMacAppBundle(application) {
  const hash = createHash('sha256')
  const buffer = Buffer.alloc(1024 * 1024)
  const visit = (relative) => {
    const path = relative ? join(application, relative) : application
    const stat = lstatSync(path)
    const type = stat.isSymbolicLink()
      ? 'link'
      : stat.isDirectory()
        ? 'directory'
        : stat.isFile()
          ? 'file'
          : null
    if (!type) {
      throw new Error('App bundle contains an unsupported filesystem entry')
    }
    hash.update(
      `${JSON.stringify([
        relative,
        type,
        stat.mode & 0o7777,
        type === 'link' ? readlinkSync(path) : type === 'file' ? stat.size : null
      ])}\n`
    )
    if (type === 'directory') {
      for (const name of readdirSync(path).sort()) {
        visit(relative ? join(relative, name) : name)
      }
    } else if (type === 'file') {
      const file = openSync(path, 'r')
      try {
        let count
        while ((count = readSync(file, buffer, 0, buffer.length, null)) > 0) {
          hash.update(buffer.subarray(0, count))
        }
      } finally {
        closeSync(file)
      }
    }
  }
  visit('')
  return hash.digest('hex')
}

export function assertMacAppBundleHash(application, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected) || hashMacAppBundle(application) !== expected) {
    throw new Error('App bundle differs from the submitted artifact; installation refused')
  }
}
