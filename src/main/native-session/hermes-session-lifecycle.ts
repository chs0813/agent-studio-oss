import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import Database from '../sqlite/sync-database'
import { splitHermesSqliteCandidate } from '../ai-vault/session-scanner-hermes-sqlite-paths'

const lifecycleSchema = z.object({ id: z.string(), archived: z.number().int().min(0).max(1) })

/** Original archive state is in state.db; the JSON transcript does not own it. */
export function readHermesSessionLifecycle(home: string, sessionId: string) {
  let db: Database | undefined
  try {
    db = new Database(join(home, 'state.db'), { readonly: true, fileMustExist: true })
    const row = lifecycleSchema.safeParse(
      db.prepare('SELECT id, archived FROM sessions WHERE id = ?').get(sessionId)
    )
    return row.success ? { sessionId: row.data.id, archived: row.data.archived === 1 } : null
  } catch {
    return null
  } finally {
    db?.close()
  }
}

export function hermesSessionStateDependencyPath(transcriptPath: string): string {
  const path =
    splitHermesSqliteCandidate(transcriptPath)?.dbPath ??
    join(dirname(dirname(transcriptPath)), 'state.db')
  return existsSync(`${path}-wal`) ? `${path}-wal` : path
}
