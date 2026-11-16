import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'

/** Sessions remembered; the least recently changed one is dropped past this. */
const MAX_SESSIONS = 500

/** Reads `/add-dir <path>`'s argument the way a shell user types it. */
export function resolveAddDirArgument(argument: string | undefined, cwd: string | undefined) {
  const raw = (argument ?? '').trim().replace(/^(["'])(.*)\1$/, '$2')
  if (!raw) {
    throw new Error('native_add_dir_path_required')
  }
  const expanded = raw === '~' || raw.startsWith('~/') ? homedir() + raw.slice(1) : raw
  const path = isAbsolute(expanded) ? resolve(expanded) : resolve(cwd ?? process.cwd(), expanded)
  let isDirectory = false
  try {
    isDirectory = statSync(path).isDirectory()
  } catch {
    // A missing path reports the same way as a file: there is no directory to add.
  }
  if (!isDirectory) {
    throw new Error(`native_add_dir_not_directory:${path}`)
  }
  return path
}

/**
 * Directories `/add-dir` added to each Claude session, kept across app restarts.
 * Why: Studio runs Claude headless, where Claude's own `/add-dir` answers "isn't available in
 * this environment". Each turn is a fresh CLI process, so Studio remembers the directories and
 * passes them as `--add-dir` on every later turn of the same session.
 */
export class ClaudeSessionDirectories {
  private entries: Map<string, string[]> | null = null
  private filePath: (() => string) | null = null

  persistTo(filePath: () => string): void {
    this.filePath = filePath
    this.entries = null
  }

  list(sessionId: string): readonly string[] {
    return this.load().get(sessionId) ?? []
  }

  /** `/add-dir <path>` as typed: resolved against the session folder, then added. */
  addFromCommand(sessionId: string, argument: string | undefined, cwd: string | undefined): void {
    this.add(sessionId, resolveAddDirArgument(argument, cwd))
  }

  add(sessionId: string, directory: string): void {
    const entries = this.load()
    const current = entries.get(sessionId) ?? []
    if (current.includes(directory)) {
      return
    }
    entries.delete(sessionId)
    entries.set(sessionId, [...current, directory])
    for (const oldest of entries.keys()) {
      if (entries.size <= MAX_SESSIONS) {
        break
      }
      entries.delete(oldest)
    }
    this.write(entries)
  }

  args(sessionId: string): string[] {
    return this.list(sessionId).flatMap((directory) => ['--add-dir', directory])
  }

  private write(entries: Map<string, string[]>): void {
    if (!this.filePath) {
      return
    }
    const target = this.filePath()
    const temporary = `${target}.tmp`
    writeFileSync(temporary, JSON.stringify(Object.fromEntries(entries)), 'utf8')
    renameSync(temporary, target)
  }

  private load(): Map<string, string[]> {
    if (!this.entries) {
      this.entries = new Map()
      if (this.filePath) {
        try {
          const parsed = z
            .record(z.string(), z.array(z.string()))
            .parse(JSON.parse(readFileSync(this.filePath(), 'utf8')))
          this.entries = new Map(Object.entries(parsed))
        } catch {
          // A missing or unreadable file means no directories were added.
        }
      }
    }
    return this.entries
  }
}
