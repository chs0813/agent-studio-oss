import { dirname } from 'node:path'
import { readHermesSessionLifecycle } from '../native-session/hermes-session-lifecycle'
import { wslGatedReadFile } from '../native-chat/wsl-transcript-fs-access'
import { basename } from 'node:path'
import type { AiVaultSession } from '../../shared/ai-vault-types'
import type { ExecutionHostId } from '../../shared/execution-host'
import type { FileWithMtime } from './session-scanner-types'
import type { TranscriptMessageSink } from './session-transcript-consumers'
import { splitHermesSqliteCandidate } from './session-scanner-hermes-sqlite-paths'
import { parseHermesSqliteSession } from './session-scanner-hermes-sqlite'
import {
  addPreviewContent,
  createAccumulator,
  finalizeSession,
  sessionIdFromFileName,
  updateTimeline
} from './session-scanner-accumulator'
import {
  arrayValue,
  asRecord,
  extractContentText,
  extractString,
  numberValue
} from './session-scanner-values'

type ParserSessionOptions = {
  executionHostId?: ExecutionHostId
  executionHostPlatform?: NodeJS.Platform | null
}

export async function parseHermesSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  if (splitHermesSqliteCandidate(file.path)) {
    return parseHermesSqliteSession(file, platform, messages)
  }
  const session = await parseHermesSessionRecord(
    file,
    await wslGatedReadFile(file.path, 'utf-8', 'scan'),
    platform,
    {},
    messages
  )
  if (!session) {
    return null
  }
  const lifecycle = readHermesSessionLifecycle(dirname(dirname(file.path)), session.sessionId)
  return lifecycle ? { ...session, providerArchived: lifecycle.archived } : session
}

/** Remote transcript content, streamed from a host that has no reader attached. */
export async function parseHermesSessionContent(
  file: FileWithMtime,
  content: string,
  platform: NodeJS.Platform = process.platform,
  options: ParserSessionOptions = {}
): Promise<AiVaultSession | null> {
  return parseHermesSessionRecord(file, content, platform, options)
}

async function parseHermesSessionRecord(
  file: FileWithMtime,
  content: string,
  platform: NodeJS.Platform,
  options: ParserSessionOptions,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  const record = asRecord(JSON.parse(content) as unknown)
  if (!record) {
    return null
  }
  const isRegistry = basename(file.path) === 'sessions.json'
  const registryRecord = isRegistry ? newestHermesRegistrySession(record) : null
  if (isRegistry && !registryRecord) {
    return null
  }
  const sessionRecord = registryRecord ?? record
  const accumulator = createAccumulator({
    agent: 'hermes',
    file,
    sessionId: extractString(sessionRecord.session_id) ?? sessionIdFromFileName(file.path),
    messages
  })
  accumulator.title = extractString(sessionRecord.display_name)
  accumulator.model = extractString(sessionRecord.model)
  accumulator.cwd = extractString(sessionRecord.cwd)
  accumulator.totalTokens = numberValue(sessionRecord.total_tokens)
  updateTimeline(
    accumulator,
    extractString(sessionRecord.session_start) ?? extractString(sessionRecord.created_at)
  )
  updateTimeline(
    accumulator,
    extractString(sessionRecord.last_updated) ?? extractString(sessionRecord.updated_at)
  )
  for (const message of arrayValue(sessionRecord.messages)) {
    const messageRecord = asRecord(message)
    const role = extractString(messageRecord?.role)
    if (role === 'user' || role === 'assistant') {
      accumulator.messageCount++
      if (role === 'user') {
        accumulator.title ??= extractContentText(messageRecord?.content)
      }
      addPreviewContent(accumulator, role, messageRecord?.content)
    }
  }
  if (accumulator.messageCount === 0) {
    accumulator.messageCount = numberValue(sessionRecord.message_count)
  }
  return finalizeSession(accumulator, platform, options)
}

function newestHermesRegistrySession(
  registry: Record<string, unknown>
): Record<string, unknown> | null {
  const sessions = Object.values(registry)
    .map(asRecord)
    .filter((entry): entry is Record<string, unknown> => Boolean(extractString(entry?.session_id)))
  return (
    sessions.toSorted(
      (left, right) => hermesRegistryTimestamp(right) - hermesRegistryTimestamp(left)
    )[0] ?? null
  )
}

function hermesRegistryTimestamp(session: Record<string, unknown>): number {
  const value = extractString(session.updated_at) ?? extractString(session.created_at)
  const timestamp = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(timestamp) ? timestamp : 0
}
