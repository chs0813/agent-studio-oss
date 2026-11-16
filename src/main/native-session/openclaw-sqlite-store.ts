import { realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import type SyncDatabase from '../sqlite/sync-database'
import {
  canReadOpenClawSessionStore,
  mapSessionRow,
  openReadonlyDatabase,
  sessionQuery,
  type OpenClawSqliteSessionRow
} from './openclaw-sqlite-store-schema'

export { canReadOpenClawSessionStore } from './openclaw-sqlite-store-schema'

export const OPENCLAW_SQLITE_STORE_NAME = 'openclaw.sqlite'
export const MAX_OPENCLAW_SQLITE_BYTES = 512 * 1024 * 1024
export const MAX_OPENCLAW_PREVIEW_EVENTS = 5

export type OpenClawSqliteSession = Readonly<{
  dbPath: string
  sessionKey: string
  sessionId: string
  updatedAt: number
  createdAt: number | null
  transcriptUpdatedAt: number | null
  status: string | null
  sessionScope: string | null
  displayName: string | null
  label: string | null
  modelProvider: string | null
  model: string | null
  messageCount: number
  totalTokens: number
  cwd: string | null
  entryJson: string
}>

export type OpenClawSqliteTranscriptEvent = Readonly<{
  seq: number
  eventJson: string
  createdAt: number
}>

export function listOpenClawSqliteStorePaths(stateDir: string): string[] {
  const dbPath = join(stateDir, 'state', OPENCLAW_SQLITE_STORE_NAME)
  if (!isBoundedRegularFile(dbPath)) {
    return []
  }
  try {
    return [realpathSync(dbPath)]
  } catch {
    return []
  }
}

export function listOpenClawSqliteSessions(dbPath: string, limit: number): OpenClawSqliteSession[] {
  let db: SyncDatabase | null = null
  try {
    db = openReadonlyDatabase(dbPath)
    if (!canReadOpenClawSessionStore(db)) {
      return []
    }
    const rows = db.prepare(sessionQuery()).all(Math.max(1, limit)) as OpenClawSqliteSessionRow[]
    return rows
      .filter((row) => isDurableOpenClawGatewaySessionKey(row.session_key))
      .map((row) => mapSessionRow(row, dbPath))
  } finally {
    db?.close()
  }
}

export function readOpenClawSqliteSession(
  dbPath: string,
  sessionKey: string
): OpenClawSqliteSession | null {
  if (!isDurableOpenClawGatewaySessionKey(sessionKey)) {
    return null
  }
  let db: SyncDatabase | null = null
  try {
    db = openReadonlyDatabase(dbPath)
    if (!canReadOpenClawSessionStore(db)) {
      return null
    }
    const row = db.prepare(sessionQuery('AND s.session_key = ?', 'LIMIT 1')).get(sessionKey) as
      | OpenClawSqliteSessionRow
      | undefined
    return row ? mapSessionRow(row, dbPath) : null
  } finally {
    db?.close()
  }
}

/** Resolve a provider UUID to its unique durable Gateway session key. */
export function resolveOpenClawSqliteSessionKeyByProviderId(
  stateDir: string,
  providerSessionId: string
): string | null {
  const normalized = providerSessionId.trim()
  if (!normalized) {
    return null
  }
  const matches = new Set<string>()
  for (const dbPath of listOpenClawSqliteStorePaths(stateDir)) {
    let db: SyncDatabase | null = null
    try {
      db = openReadonlyDatabase(dbPath)
      if (!canReadOpenClawSessionStore(db)) {
        continue
      }
      const rows = db
        .prepare(
          `SELECT session_key
             FROM acp_replay_sessions
            WHERE session_id = ?
            LIMIT 2`
        )
        .all(normalized) as { session_key?: unknown }[]
      for (const row of rows) {
        if (
          typeof row.session_key === 'string' &&
          isDurableOpenClawGatewaySessionKey(row.session_key)
        ) {
          matches.add(row.session_key)
        }
      }
      if (matches.size > 1) {
        return null
      }
    } catch {
      // A locked or migrating store is not an identity proof.
    } finally {
      db?.close()
    }
  }
  return matches.size === 1 ? [...matches][0]! : null
}

export function readOpenClawSqliteTranscriptEvents(
  dbPath: string,
  sessionId: string,
  limit = MAX_OPENCLAW_PREVIEW_EVENTS
): OpenClawSqliteTranscriptEvent[] {
  let db: SyncDatabase | null = null
  try {
    db = openReadonlyDatabase(dbPath)
    if (!canReadOpenClawSessionStore(db)) {
      return []
    }
    return db
      .prepare(
        `SELECT seq, update_json AS eventJson, at AS createdAt
         FROM acp_replay_events
         WHERE session_id = ?
         ORDER BY seq DESC
         LIMIT ?`
      )
      .all(sessionId, Math.max(1, limit)) as OpenClawSqliteTranscriptEvent[]
  } finally {
    db?.close()
  }
}

/** Read only message-graph rows for the Native Chat history surface. */
export function readOpenClawSqliteMessageEvents(
  dbPath: string,
  sessionId: string,
  limit: number
): OpenClawSqliteTranscriptEvent[] {
  let db: SyncDatabase | null = null
  try {
    db = openReadonlyDatabase(dbPath)
    if (!canReadOpenClawSessionStore(db)) {
      return []
    }
    return db
      .prepare(
        `SELECT seq, update_json AS eventJson, at AS createdAt
         FROM acp_replay_events
         WHERE session_id = ?
           AND json_extract(update_json, '$.sessionUpdate') IN (
             'user_message_chunk',
             'agent_message_chunk'
           )
         ORDER BY seq DESC
         LIMIT ?`
      )
      .all(sessionId, Math.max(1, limit)) as OpenClawSqliteTranscriptEvent[]
  } finally {
    db?.close()
  }
}

function isBoundedRegularFile(path: string): boolean {
  try {
    const file = statSync(path)
    return file.isFile() && file.size <= MAX_OPENCLAW_SQLITE_BYTES
  } catch {
    return false
  }
}
