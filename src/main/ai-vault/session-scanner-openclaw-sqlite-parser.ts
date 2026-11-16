import type { AiVaultSession } from '../../shared/ai-vault-types'
import { dirname } from 'node:path'
import { buildAiVaultResumeCommand } from '../../shared/ai-vault-types'
import {
  addPreviewMessage,
  createAccumulator,
  finalizeSession,
  updateTimeline
} from './session-scanner-accumulator'
import { decodeOpenClawReplayEvent } from '../native-chat/transcript-line-decoders-openclaw'
import {
  readOpenClawSqliteSession,
  readOpenClawSqliteTranscriptEvents
} from '../native-session/openclaw-sqlite-store'
import {
  readOpenClawSqliteTranscriptSummary,
  readOpenClawSqliteSessionLifecycle
} from '../native-session/openclaw-sqlite-transcript-history'
import { splitOpenClawSqliteCandidate } from './session-scanner-openclaw-sqlite-paths'
import type { FileWithMtime } from './session-scanner-types'

/** Parse one OpenClaw 2026.9+ session from its authoritative active transcript graph. */
export async function parseOpenClawSqliteSession(
  file: FileWithMtime,
  platform: NodeJS.Platform
): Promise<AiVaultSession | null> {
  const candidate = splitOpenClawSqliteCandidate(file.path)
  if (!candidate) {
    return null
  }
  const row = readOpenClawSqliteSession(candidate.dbPath, candidate.sessionKey)
  if (!row) {
    return null
  }
  const accumulator = createAccumulator({
    agent: 'openclaw',
    file: {
      ...file,
      path: row.dbPath,
      mtimeMs: row.updatedAt,
      modifiedAt: new Date(row.updatedAt).toISOString()
    },
    sessionId: row.sessionKey
  })
  accumulator.title = row.displayName ?? row.label
  accumulator.cwd = row.cwd
  accumulator.model = row.model
  accumulator.messageCount = row.messageCount
  updateTimeline(accumulator, row.createdAt)
  updateTimeline(accumulator, row.updatedAt)
  updateTimeline(accumulator, row.transcriptUpdatedAt)

  const events = readOpenClawSqliteTranscriptEvents(row.dbPath, row.sessionId)
  let nativeHistory: ReturnType<typeof readOpenClawSqliteTranscriptSummary> = null
  if (events.length === 0 || row.messageCount === 0) {
    try {
      nativeHistory = readOpenClawSqliteTranscriptSummary(
        dirname(dirname(row.dbPath)),
        row.sessionKey,
        5
      )
    } catch {
      // An unavailable per-agent transcript must not hide the ACP session row.
    }
  }
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event) {
      const message = decodeOpenClawReplayEvent(
        event.eventJson,
        event.createdAt,
        `openclaw-sqlite:${row.sessionId}:${event.seq}`
      )
      if (message && (message.role === 'user' || message.role === 'assistant')) {
        addPreviewMessage(accumulator, {
          role: message.role,
          text: message.blocks
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join(''),
          timestamp: message.timestamp
        })
      }
      updateTimeline(accumulator, event.createdAt)
    }
  }
  if (events.length === 0) {
    for (const message of nativeHistory?.messages ?? []) {
      if (message.role !== 'user' && message.role !== 'assistant') {
        continue
      }
      addPreviewMessage(accumulator, {
        role: message.role,
        text: message.blocks
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join(''),
        timestamp: message.timestamp
      })
      updateTimeline(accumulator, message.timestamp)
    }
  }
  accumulator.sessionId = row.sessionKey
  accumulator.messageCount = Math.max(row.messageCount, nativeHistory?.eventCount ?? 0)
  accumulator.totalTokens = Math.max(row.totalTokens, accumulator.totalTokens)
  const session = finalizeSession(accumulator, platform)
  if (!session) {
    return null
  }
  let lifecycle: ReturnType<typeof readOpenClawSqliteSessionLifecycle> = null
  try {
    lifecycle = readOpenClawSqliteSessionLifecycle(dirname(dirname(row.dbPath)), row.sessionKey)
  } catch {
    // Unavailable native lifecycle must not hide the durable replay/history.
  }
  return {
    ...session,
    sessionId: row.sessionKey,
    ...(lifecycle ? { providerArchived: lifecycle.providerArchived } : {}),
    resumeCommand: buildAiVaultResumeCommand({
      agent: 'openclaw',
      sessionId: row.sessionKey,
      cwd: row.cwd,
      platform
    })
  }
}
