import { statSync } from 'node:fs'
import { join } from 'node:path'
import Database from '../sqlite/sync-database'

/** Step kinds in an Antigravity conversation's `steps` table. */
const MODEL_REPLY = 15
const TOOL_CALL = 132
const STEP_RUNNING = 2
/**
 * A run whose record has not moved for this long is not running, whatever its last step says.
 * Why: a provider error can end a run on an error step, which otherwise means "will retry".
 */
export const ANTIGRAVITY_RUN_STALE_MS = 5 * 60_000

type LastStep = { type: number; status: number }

/**
 * Whether Antigravity still runs a conversation, from its own record. ACP says nothing while the
 * model generates, and a finished background command wakes the run with no Studio prompt.
 * The run rests only on a model reply; a wake message, a user message or a finished tool as the
 * last step means the model is generating, and a foreground tool still runs. Steps are written
 * when they end, so this is read only after the agent has been quiet for a while.
 */
export function antigravityRunState(
  conversations: string,
  sessionId: string,
  now = Date.now()
): boolean | null {
  if (!/^[\w-]+$/.test(sessionId)) {
    return null
  }
  const path = join(conversations, `${sessionId}.db`)
  let db: Database | null = null
  try {
    db = new Database(path, { readonly: true, fileMustExist: true, timeout: 100 })
    const last = db
      .prepare('SELECT step_type AS type, status FROM steps ORDER BY idx DESC LIMIT 1')
      .get() as LastStep | undefined
    if (!last) {
      return null
    }
    if (last.type === MODEL_REPLY && last.status !== 7) {
      return false
    }
    if (last.type === TOOL_CALL && last.status === STEP_RUNNING) {
      return true
    }
    return now - lastWrite(path) < ANTIGRAVITY_RUN_STALE_MS
  } catch {
    return null
  } finally {
    db?.close()
  }
}

/** The conversation's last write; the WAL takes writes before they reach the main file. */
function lastWrite(path: string): number {
  let latest = 0
  for (const file of [path, `${path}-wal`]) {
    try {
      latest = Math.max(latest, statSync(file).mtimeMs)
    } catch {
      // No WAL yet.
    }
  }
  return latest
}
