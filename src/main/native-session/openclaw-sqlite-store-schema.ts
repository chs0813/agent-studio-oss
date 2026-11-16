import SyncDatabase from '../sqlite/sync-database'
import { columnExists, tableExists } from '../opencode-usage/schema-helpers'
import type { OpenClawSqliteSession } from './openclaw-sqlite-store'

export type OpenClawSqliteSessionRow = {
  session_key: string
  session_id: string
  updated_at: number
  created_at: number | null
  complete: number
  cwd: string | null
  display_name: string | null
  message_count: number
  total_tokens: number | null
}

export function openReadonlyDatabase(dbPath: string): SyncDatabase {
  const db = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true, timeout: 100 })
  db.pragma('query_only = ON')
  return db
}

/** OpenClaw 2026.9.1 ACP replay ledger authority contract. */
export function canReadOpenClawSessionStore(db: SyncDatabase): boolean {
  return (
    tableExists(db, 'acp_replay_sessions') &&
    tableExists(db, 'acp_replay_events') &&
    ['session_id', 'session_key', 'cwd', 'complete', 'created_at', 'updated_at'].every((column) =>
      columnExists(db, 'acp_replay_sessions', column)
    ) &&
    ['session_id', 'seq', 'at', 'update_json'].every((column) =>
      columnExists(db, 'acp_replay_events', column)
    )
  )
}

export function sessionQuery(extraPredicate = '', limitClause = 'LIMIT ?'): string {
  return `SELECT
      s.session_key,
      s.session_id,
      s.updated_at,
      s.created_at,
      s.complete,
      s.cwd,
      (
        SELECT json_extract(info.update_json, '$.title')
          FROM acp_replay_events info
         WHERE info.session_id = s.session_id
           AND json_extract(info.update_json, '$.sessionUpdate') = 'session_info_update'
         ORDER BY info.seq DESC
         LIMIT 1
      ) AS display_name,
      (
        SELECT COUNT(*)
          FROM acp_replay_events message
         WHERE message.session_id = s.session_id
           AND json_extract(message.update_json, '$.sessionUpdate') IN (
             'user_message_chunk',
             'agent_message_chunk'
           )
      ) AS message_count,
      (
        SELECT CAST(json_extract(usage.update_json, '$.used') AS INTEGER)
          FROM acp_replay_events usage
         WHERE usage.session_id = s.session_id
           AND json_extract(usage.update_json, '$.sessionUpdate') = 'usage_update'
         ORDER BY usage.seq DESC
         LIMIT 1
      ) AS total_tokens
    FROM acp_replay_sessions s
    WHERE 1 = 1
    ${extraPredicate}
    ORDER BY s.updated_at DESC
    ${limitClause}`
}

export function mapSessionRow(
  row: OpenClawSqliteSessionRow,
  dbPath: string
): OpenClawSqliteSession {
  const createdAt = positiveNumber(row.created_at)
  const updatedAt = Math.max(0, row.updated_at)
  const totalTokens = Math.max(0, row.total_tokens ?? 0)
  return {
    dbPath,
    sessionKey: row.session_key,
    sessionId: row.session_id,
    updatedAt,
    createdAt,
    transcriptUpdatedAt: updatedAt,
    status: row.complete === 1 ? 'completed' : 'active',
    sessionScope: 'acp-replay',
    displayName: row.display_name,
    label: null,
    modelProvider: null,
    model: null,
    messageCount: Math.max(0, row.message_count),
    totalTokens,
    cwd: row.cwd,
    entryJson: JSON.stringify({ cwd: row.cwd, totalTokens })
  }
}

function positiveNumber(value: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}
