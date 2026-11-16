import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  asRecord,
  extractString,
  parseJsonObject,
  timestampMs
} from '../ai-vault/session-scanner-values'

type GrokTurnTimestampEvidence = {
  promptIndex: number
  userText: string
  userTimestamp: number | null
  assistantText: string
  assistantTimestamp: number | null
}

type GrokUpdateEvidence = {
  turns: Map<number, GrokTurnTimestampEvidence>
}

type GrokUpdateCacheEntry = {
  size: number
  mtimeMs: number
  evidence: GrokUpdateEvidence
}

const UPDATE_CACHE_LIMIT = 12
const updateCache = new Map<string, GrokUpdateCacheEntry>()

function normalizedText(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function messageText(message: NativeChatMessage): string {
  return normalizedText(
    message.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
  )
}

function updateText(value: unknown): string {
  const content = asRecord(value)
  if (!content) {
    return ''
  }
  // ACP message chunks are deltas. Preserve leading/trailing whitespace while
  // concatenating them; trimming each chunk would turn "all " + "passed"
  // into the different message "allpassed".
  return typeof content.text === 'string' ? content.text : ''
}

function promptIndex(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

function eventTimestamp(record: Record<string, unknown>): number | null {
  const params = asRecord(record.params)
  const update = asRecord(params?.update)
  const candidates = [
    asRecord(params?._meta)?.agentTimestampMs,
    asRecord(update?._meta)?.agentTimestampMs,
    record.timestamp
  ]
  for (const candidate of candidates) {
    const parsed = timestampMs(candidate)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }
  return null
}

function emptyTurn(index: number): GrokTurnTimestampEvidence {
  return {
    promptIndex: index,
    userText: '',
    userTimestamp: null,
    assistantText: '',
    assistantTimestamp: null
  }
}

async function parseUpdateEvidence(filePath: string): Promise<GrokUpdateEvidence> {
  const turns = new Map<number, GrokTurnTimestampEvidence>()
  let currentPromptIndex: number | null = null
  const lines = createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  for await (const line of lines) {
    const record = parseJsonObject(line)
    const params = asRecord(record?.params)
    const update = asRecord(params?.update)
    const updateType = extractString(update?.sessionUpdate)
    if (record?.method !== 'session/update' || !update || !updateType) {
      continue
    }
    const timestamp = eventTimestamp(record)
    const text = updateText(update.content)
    if (updateType === 'user_message_chunk') {
      const index = promptIndex(asRecord(update._meta)?.promptIndex)
      if (index === null) {
        continue
      }
      currentPromptIndex = index
      const turn = turns.get(index) ?? emptyTurn(index)
      turn.userText += text
      turn.userTimestamp ??= timestamp
      turns.set(index, turn)
      continue
    }
    if (updateType === 'agent_message_chunk' && currentPromptIndex !== null) {
      const turn = turns.get(currentPromptIndex) ?? emptyTurn(currentPromptIndex)
      turn.assistantText += text
      // The durable assistant row represents the completed message, so the
      // final matching chunk is its most accurate available completion time.
      turn.assistantTimestamp = timestamp ?? turn.assistantTimestamp
      turns.set(currentPromptIndex, turn)
    }
  }

  return { turns }
}

async function readUpdateEvidence(transcriptPath: string): Promise<GrokUpdateEvidence | null> {
  const updatesPath = join(dirname(transcriptPath), 'updates.jsonl')
  let version: Awaited<ReturnType<typeof stat>>
  try {
    version = await stat(updatesPath)
  } catch {
    return null
  }
  const cached = updateCache.get(updatesPath)
  if (cached && cached.size === version.size && cached.mtimeMs === version.mtimeMs) {
    return cached.evidence
  }
  const evidence = await parseUpdateEvidence(updatesPath)
  updateCache.delete(updatesPath)
  updateCache.set(updatesPath, { size: version.size, mtimeMs: version.mtimeMs, evidence })
  while (updateCache.size > UPDATE_CACHE_LIMIT) {
    const oldest = updateCache.keys().next().value
    if (typeof oldest !== 'string') {
      break
    }
    updateCache.delete(oldest)
  }
  return evidence
}

function promptIndexFromTurnId(turnId: string | undefined): number | null {
  const match = turnId?.match(/^grok-prompt:(\d+)$/)
  return match ? promptIndex(match[1]) : null
}

/**
 * Grok's durable chat_history.jsonl omits message timestamps. Its sibling ACP
 * updates.jsonl carries provider event times. Enrich only exact, correlated
 * user/assistant messages; unmatched rows deliberately remain timestamp:null.
 */
export async function enrichGrokTranscriptTimestamps(
  transcriptPath: string,
  messages: NativeChatMessage[]
): Promise<NativeChatMessage[]> {
  if (messages.length === 0) {
    return messages
  }
  const evidence = await readUpdateEvidence(transcriptPath)
  if (!evidence) {
    return messages
  }
  let currentPromptIndex: number | null = null
  let changed = false
  const enriched = messages.map((message) => {
    if (message.timestamp !== null) {
      return message
    }
    if (message.role === 'user') {
      const index = promptIndexFromTurnId(message.turnId)
      currentPromptIndex = index
      const turn = index === null ? null : evidence.turns.get(index)
      if (
        !turn ||
        turn.userTimestamp === null ||
        normalizedText(turn.userText) !== messageText(message)
      ) {
        return message
      }
      changed = true
      return { ...message, timestamp: turn.userTimestamp }
    }
    if (message.role !== 'assistant') {
      return message
    }
    const text = messageText(message)
    const turn = currentPromptIndex === null ? null : evidence.turns.get(currentPromptIndex)
    if (turn && turn.assistantTimestamp !== null && normalizedText(turn.assistantText) === text) {
      changed = true
      return { ...message, timestamp: turn.assistantTimestamp }
    }
    // Without the correlated user prompt, identical assistant text could
    // belong to any historical turn. Keep it unknown instead of guessing.
    return message
  })
  return changed ? enriched : messages
}

export function clearGrokUpdateTimestampCacheForTests(): void {
  updateCache.clear()
}
