import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

/** Sessions remembered; the oldest choice is dropped past this. */
const MAX_SESSIONS = 500

/**
 * The permission mode chosen in Studio for each Claude session, kept across app restarts.
 * Why: each turn is a fresh CLI process launched with `--permission-mode`; holding the
 * choice only in memory sent "skip permission approval" sessions back to `auto` after a
 * restart, and approvals reappeared.
 */
export class ClaudePermissionModeStore {
  private modes: Map<string, string> | null = null

  /** Resolved on first use, so building the adapter never touches app paths. */
  constructor(private readonly filePath: () => string) {}

  get(sessionId: string): string | undefined {
    return this.load().get(sessionId)
  }

  delete(sessionId: string): void {
    const modes = this.load()
    if (!modes.has(sessionId)) {
      return
    }
    modes.delete(sessionId)
    this.write(modes)
  }

  set(sessionId: string, mode: string): void {
    const modes = this.load()
    if (modes.get(sessionId) === mode) {
      return
    }
    // Re-inserted last, so the size cap drops the least recently chosen session.
    modes.delete(sessionId)
    modes.set(sessionId, mode)
    for (const oldest of modes.keys()) {
      if (modes.size <= MAX_SESSIONS) {
        break
      }
      modes.delete(oldest)
    }
    this.write(modes)
  }

  private write(modes: Map<string, string>): void {
    const temporary = `${this.filePath()}.tmp`
    writeFileSync(temporary, JSON.stringify(Object.fromEntries(modes)), 'utf8')
    renameSync(temporary, this.filePath())
  }

  private load(): Map<string, string> {
    if (!this.modes) {
      try {
        const parsed = z
          .record(z.string(), z.string())
          .parse(JSON.parse(readFileSync(this.filePath(), 'utf8')))
        this.modes = new Map(Object.entries(parsed))
      } catch {
        // A missing or unreadable file means no remembered choices.
        this.modes = new Map()
      }
    }
    return this.modes
  }
}
