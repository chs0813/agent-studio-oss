import { createHash } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

/** Only the unsent reservation persists; consuming it never authorizes replay after a crash. */
export class ClaudePendingSessionCreates {
  private readonly memory = new Set<string>()

  // Why: the adapter table is built at module load, before Electron paths are safe to read.
  constructor(private readonly resolveDirectory?: () => string) {}

  private get directory(): string | undefined {
    return this.resolveDirectory?.()
  }

  add(sessionId: string): void {
    if (!this.directory) {
      this.memory.add(sessionId)
      return
    }
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    try {
      closeSync(openSync(this.path(sessionId), 'wx', 0o600))
    } catch (error) {
      if (!hasCode(error, 'EEXIST') || !this.has(sessionId)) {
        throw error
      }
    }
  }

  has(sessionId: string): boolean {
    if (!this.directory) {
      return this.memory.has(sessionId)
    }
    try {
      if (!lstatSync(this.path(sessionId)).isFile()) {
        throw new Error('claude_pending_session_marker_invalid')
      }
      return true
    } catch (error) {
      if (hasCode(error, 'ENOENT')) {
        return false
      }
      throw error
    }
  }

  delete(sessionId: string): boolean {
    if (!this.directory) {
      return this.memory.delete(sessionId)
    }
    try {
      unlinkSync(this.path(sessionId))
      return true
    } catch (error) {
      if (hasCode(error, 'ENOENT')) {
        return false
      }
      throw error
    }
  }

  close(): void {
    this.memory.clear()
  }

  private path(sessionId: string): string {
    return join(this.directory ?? '', createHash('sha256').update(sessionId).digest('hex'))
  }
}
