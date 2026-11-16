import type { NativeChatMessage } from '../../shared/native-chat-types'
import { decodeOpenClawReplayEvent } from '../native-chat/transcript-line-decoders-openclaw'
import { readOpenClawSqliteTranscriptHistory } from './openclaw-sqlite-transcript-history'
import {
  listOpenClawSqliteStorePaths,
  readOpenClawSqliteMessageEvents,
  readOpenClawSqliteSession
} from './openclaw-sqlite-store'

const MAX_NATIVE_HISTORY_EVENTS = 20_000

/**
 * Read the current OpenClaw ACP replay ledger without starting an ACP process.
 * SQLite acp_replay_sessions/acp_replay_events are the live authority; a missing or
 * ambiguous store is reported as unavailable so the caller can try ACP.
 */
export function readOpenClawSqliteNativeChatHistory(
  stateDir: string,
  sessionKey: string,
  limit: number
): NativeChatMessage[] | null {
  const normalizedKey = sessionKey.trim()
  if (!normalizedKey) {
    return null
  }
  const transcript = readOpenClawSqliteTranscriptHistory(stateDir, normalizedKey, limit)
  if (transcript !== null) {
    return transcript
  }
  const sessions = listOpenClawSqliteStorePaths(stateDir).flatMap((dbPath) => {
    const session = readOpenClawSqliteSession(dbPath, normalizedKey)
    return session ? [session] : []
  })
  if (sessions.length !== 1) {
    return null
  }

  const session = sessions[0]!
  const messageLimit = Math.max(1, Math.floor(limit))
  const eventLimit = Math.min(
    MAX_NATIVE_HISTORY_EVENTS,
    Math.max(messageLimit * 8, session.messageCount)
  )
  const events = readOpenClawSqliteMessageEvents(session.dbPath, session.sessionId, eventLimit)
  const messages: NativeChatMessage[] = []
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (!event) {
      continue
    }
    const message = decodeOpenClawReplayEvent(
      event.eventJson,
      event.createdAt,
      `openclaw-sqlite:${session.sessionId}:${event.seq}`
    )
    if (message) {
      messages.push(message)
    }
  }
  return messages.slice(-messageLimit)
}
