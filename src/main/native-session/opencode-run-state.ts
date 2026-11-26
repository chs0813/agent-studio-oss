import Database from '../sqlite/sync-database'

type SessionTimes = { busy: number | null; idle: number | null }

/**
 * Whether OpenCode still runs a session, from its own record: it stamps `time_busy` when a run
 * starts and `time_idle` when it ends. A background job's notification restarts a run with no
 * Studio prompt, and ACP has no frame that says so.
 */
export function openCodeRunState(dbPath: string, sessionId: string): boolean | null {
  let db: Database | null = null
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 100 })
    const row = db
      .prepare('SELECT time_busy AS busy, time_idle AS idle FROM session_v2 WHERE id = ?')
      .get(sessionId) as SessionTimes | undefined
    if (!row) {
      return null
    }
    return row.busy !== null && row.busy > (row.idle ?? 0)
  } catch {
    // Older OpenCode keeps no run times.
    return null
  } finally {
    db?.close()
  }
}
