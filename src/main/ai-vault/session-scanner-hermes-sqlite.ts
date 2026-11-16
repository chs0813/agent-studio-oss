import { z } from 'zod'
import type { AiVaultSession } from '../../shared/ai-vault-types'
import Database from '../sqlite/sync-database'
import { columnExists } from '../opencode-usage/schema-helpers'
import {
  addPreviewContent,
  createAccumulator,
  finalizeSession,
  updateTimeline
} from './session-scanner-accumulator'
import { extractContentText } from './session-scanner-values'
import type { FileWithMtime } from './session-scanner-types'
import type { TranscriptMessageSink } from './session-transcript-consumers'
import { splitHermesSqliteCandidate } from './session-scanner-hermes-sqlite-paths'
import { shouldCaptureFullFirstUserPrompt } from './session-scanner-first-user-prompt'

const sessionSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  model: z.string().nullable(),
  cwd: z.string().nullable(),
  started_at: z.number(),
  ended_at: z.number().nullable(),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  archived: z.number().nullable(),
  message_count: z.number()
})
const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().nullable(),
  timestamp: z.number().nullable()
})

export async function parseHermesSqliteSession(
  file: FileWithMtime,
  platform: NodeJS.Platform,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  const source = splitHermesSqliteCandidate(file.path)
  if (!source) {
    return null
  }
  const db = new Database(source.dbPath, { readonly: true, fileMustExist: true })
  try {
    const archiveColumn = columnExists(db, 'sessions', 'archived') ? 'archived' : 'NULL AS archived'
    const row = sessionSchema.safeParse(
      db
        .prepare(`SELECT id, title, model, cwd, started_at, ended_at,
      input_tokens, output_tokens, message_count, ${archiveColumn} FROM sessions WHERE id = ?`)
        .get(source.sessionId)
    )
    if (!row.success) {
      return null
    }
    const accumulator = createAccumulator({
      agent: 'hermes',
      file,
      sessionId: row.data.id,
      messages
    })
    accumulator.title = row.data.title
    accumulator.model = row.data.model
    accumulator.cwd = row.data.cwd
    accumulator.totalTokens = (row.data.input_tokens ?? 0) + (row.data.output_tokens ?? 0)
    accumulator.messageCount = row.data.message_count
    updateTimeline(accumulator, row.data.started_at)
    updateTimeline(accumulator, row.data.ended_at)
    updateTimeline(accumulator, file.mtimeMs)
    const displayFilter =
      columnExists(db, 'messages', 'active') && columnExists(db, 'messages', 'compacted')
        ? ' AND (active = 1 OR compacted = 1)'
        : ''
    const select = `SELECT role, content, timestamp FROM messages
      WHERE session_id = ? AND role IN ('user', 'assistant')${displayFilter}`
    if (!accumulator.title) {
      const first = messageSchema.safeParse(
        db.prepare(`${select} AND role = 'user' ORDER BY id LIMIT 1`).get(source.sessionId)
      )
      if (first.success) {
        accumulator.title = extractContentText(decodeContent(first.data.content))
      }
    }
    // List scans read only previews; full transcript consumers retain every visible turn.
    const rows =
      messages?.active || shouldCaptureFullFirstUserPrompt()
        ? db.prepare(`${select} ORDER BY id`).iterate(source.sessionId)
        : db.prepare(`${select} ORDER BY id DESC LIMIT 5`).all(source.sessionId).toReversed()
    for (const value of rows) {
      const message = messageSchema.parse(value)
      const content = decodeContent(message.content)
      if (message.role === 'user') {
        accumulator.title ??= extractContentText(content)
      }
      addPreviewContent(accumulator, message.role, content, message.timestamp)
    }
    const session = finalizeSession(accumulator, platform)
    return session && (row.data.archived === 0 || row.data.archived === 1)
      ? { ...session, providerArchived: row.data.archived === 1 }
      : session
  } finally {
    db.close()
  }
}

function decodeContent(content: string | null): unknown {
  if (!content || !content.trimStart().startsWith('[')) {
    return content
  }
  try {
    const parsed: unknown = JSON.parse(content)
    return Array.isArray(parsed) ? parsed : content
  } catch {
    return content
  }
}
