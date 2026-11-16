import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { asRecord, extractString, parseJsonObject } from '../ai-vault/session-scanner-values'
import { claudeContentBlocks } from '../native-chat/transcript-record-blocks'
import { columnExists, tableExists } from '../opencode-usage/schema-helpers'
import type SyncDatabase from '../sqlite/sync-database'
import type { SessionSidecarObservation } from '../ai-vault/session-sidecar-stat'
import { openReadonlyDatabase } from './openclaw-sqlite-store-schema'

const MAX_TRANSCRIPT_EVENTS = 20_000
const MAX_DATABASE_BYTES = 512 * 1024 * 1024

/** OpenClaw's ACP replay only covers the latest turn; the active transcript owns conversation history. */
export function readOpenClawSqliteTranscriptHistory(
  stateDir: string,
  sessionKey: string,
  limit: number
): NativeChatMessage[] | null {
  return readOpenClawSqliteTranscriptSummary(stateDir, sessionKey, limit)?.messages ?? null
}

export function readOpenClawSqliteTranscriptSummary(
  stateDir: string,
  sessionKey: string,
  limit: number
): { messages: NativeChatMessage[]; eventCount: number } | null {
  const db = openOpenClawAgentDatabase(stateDir, sessionKey)
  if (!db) {
    return null
  }
  try {
    if (
      !tableExists(db, 'session_windows') ||
      !tableExists(db, 'session_transcript_active_events') ||
      !tableExists(db, 'transcript_events')
    ) {
      return null
    }
    const window = asRecord(
      db
        .prepare(
          'SELECT session_id FROM session_windows WHERE session_key = ? ORDER BY updated_at DESC LIMIT 1'
        )
        .get(sessionKey)
    )
    const sessionId = extractString(window?.session_id)
    if (!sessionId) {
      return null
    }
    const countRow = asRecord(
      db
        .prepare(
          `SELECT COUNT(*) AS event_count
         FROM session_transcript_active_events a
         JOIN transcript_events e ON e.session_id = a.session_id AND e.seq = a.event_seq
        WHERE a.session_id = ? AND json_extract(e.event_json, '$.message.role') IN ('user', 'assistant')`
        )
        .get(sessionId)
    )
    const eventCount = typeof countRow?.event_count === 'number' ? countRow.event_count : 0
    const eventLimit = Math.min(MAX_TRANSCRIPT_EVENTS, Math.max(1, Math.floor(limit)) * 8)
    const rows: unknown[] = db
      .prepare(
        `SELECT e.seq, e.event_json, e.created_at
         FROM session_transcript_active_events a
         JOIN transcript_events e ON e.session_id = a.session_id AND e.seq = a.event_seq
        WHERE a.session_id = ? AND json_extract(e.event_json, '$.message.role') IN ('user', 'assistant')
        ORDER BY a.active_position DESC LIMIT ?`
      )
      .all(sessionId, eventLimit)
    const messages: NativeChatMessage[] = []
    for (let index = rows.length - 1; index >= 0; index--) {
      const row = asRecord(rows[index])
      const event = parseJsonObject(extractString(row?.event_json) ?? '')
      const payload = asRecord(event?.message)
      const role = payload?.role
      if (!payload || (role !== 'user' && role !== 'assistant')) {
        continue
      }
      const content = payload.content
      const text =
        role === 'user' && typeof content === 'string'
          ? content.replace(/^\[Working directory: [^\n]+\]\n\n/u, '')
          : content
      const blocks = claudeContentBlocks(text).filter((block) => block.type === 'text')
      if (blocks.length === 0) {
        continue
      }
      const seq = row?.seq
      if (typeof seq !== 'number') {
        continue
      }
      messages.push({
        id: `openclaw-transcript:${sessionId}:${seq}`,
        role,
        blocks,
        timestamp: typeof row?.created_at === 'number' ? row.created_at : 0,
        source: 'transcript'
      })
    }
    return { messages: messages.slice(-Math.max(1, Math.floor(limit))), eventCount }
  } finally {
    db.close()
  }
}

function openOpenClawAgentDatabase(stateDir: string, sessionKey: string): SyncDatabase | null {
  const agentId = /^agent:([A-Za-z0-9_-]+):.+$/u.exec(sessionKey)?.[1]
  if (!agentId) {
    return null
  }
  const dbPath = join(stateDir, 'agents', agentId, 'agent', 'openclaw-agent.sqlite')
  try {
    const file = statSync(dbPath)
    if (!file.isFile() || file.size > MAX_DATABASE_BYTES) {
      return null
    }
  } catch {
    return null
  }

  return openReadonlyDatabase(dbPath)
}

/** Native lifecycle belongs to the agent database, not the ACP replay ledger. */
export function readOpenClawSqliteSessionLifecycle(
  stateDir: string,
  sessionKey: string
): { sessionId: string; providerArchived: boolean } | null {
  const db = openOpenClawAgentDatabase(stateDir, sessionKey)
  if (!db) {
    return null
  }
  try {
    if (
      !tableExists(db, 'session_nodes') ||
      !['session_key', 'current_session_id', 'entry_valid', 'archived_at'].every((column) =>
        columnExists(db, 'session_nodes', column)
      )
    ) {
      return null
    }
    const row = asRecord(
      db
        .prepare(`SELECT current_session_id AS sessionId,
      archived_at AS archivedAt FROM session_nodes
      WHERE session_key = ? AND entry_valid = 1 LIMIT 1`)
        .get(sessionKey)
    )
    if (
      !row ||
      typeof row.sessionId !== 'string' ||
      !row.sessionId ||
      !(
        row.archivedAt === null ||
        (typeof row.archivedAt === 'number' && Number.isFinite(row.archivedAt))
      )
    ) {
      return null
    }
    return { sessionId: row.sessionId, providerArchived: row.archivedAt !== null }
  } finally {
    db.close()
  }
}

/** Agent DB and WAL own lifecycle changes even when the ACP replay ledger is unchanged. */
export function observeOpenClawSqliteAgentStore(
  stateDir: string,
  sessionKey: string
): SessionSidecarObservation {
  const agentId = /^agent:([A-Za-z0-9_-]+):.+$/u.exec(sessionKey)?.[1]
  if (!agentId) {
    return 'none'
  }
  const path = join(stateDir, 'agents', agentId, 'agent', 'openclaw-agent.sqlite')
  try {
    const file = statSync(path)
    if (!file.isFile() || file.size > MAX_DATABASE_BYTES) {
      return 'unknown'
    }
    let wal
    try {
      wal = statSync(`${path}-wal`)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        return 'unknown'
      }
    }
    return {
      path,
      mtimeMs: Math.max(file.mtimeMs, wal?.mtimeMs ?? 0),
      sizeBytes: file.size + (wal?.size ?? 0)
    }
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 'none' : 'unknown'
  }
}
