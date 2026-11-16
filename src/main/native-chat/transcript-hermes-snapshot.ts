import { readFile } from 'node:fs/promises'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { asRecord, extractString, timestampMs } from '../ai-vault/session-scanner-values'
import { claudeContentBlocks } from './transcript-record-blocks'

export async function readHermesSnapshotMessages(
  filePath: string,
  limit: number
): Promise<{ messages: NativeChatMessage[]; hasMore: boolean; beforeOffset: number }> {
  const content = await readFile(filePath, 'utf8')
  const record = asRecord(JSON.parse(content) as unknown)
  const messages = Array.isArray(record?.messages)
    ? record.messages.flatMap((value, index) => decodeHermesMessage(value, index))
    : []
  const selected = limit > 0 ? messages.slice(Math.max(0, messages.length - limit)) : []
  return {
    messages: selected,
    hasMore: limit > 0 && messages.length > selected.length,
    beforeOffset: Buffer.byteLength(content, 'utf8')
  }
}

function decodeHermesMessage(value: unknown, index: number): NativeChatMessage[] {
  const record = asRecord(value)
  const role = extractString(record?.role)
  if (role !== 'user' && role !== 'assistant' && role !== 'tool' && role !== 'system') {
    return []
  }
  const blocks = claudeContentBlocks(record?.content)
  if (blocks.length === 0) {
    return []
  }
  return [
    {
      id: extractString(record?.id) ?? `hermes:${index}`,
      role,
      blocks,
      timestamp: timestampMs(record?.timestamp ?? record?.created_at ?? record?.time),
      source: 'transcript'
    }
  ]
}
