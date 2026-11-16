// OpenClaw ACP replay event -> NativeChatMessage decoder.

import type { NativeChatMessage } from '../../shared/native-chat-types'
import { asRecord, extractString, parseJsonObject } from '../ai-vault/session-scanner-values'
import { claudeContentBlocks } from './transcript-record-blocks'

export function decodeOpenClawReplayEvent(
  updateJson: string,
  createdAt: number,
  fallbackId: string
): NativeChatMessage | null {
  const update = parseJsonObject(updateJson)
  const sessionUpdate = extractString(update?.sessionUpdate)
  const role =
    sessionUpdate === 'user_message_chunk'
      ? 'user'
      : sessionUpdate === 'agent_message_chunk'
        ? 'assistant'
        : null
  if (!role) {
    return null
  }
  const content = asRecord(update?.content)
  const blocks = claudeContentBlocks(content ? [content] : null)
  if (blocks.length === 0) {
    return null
  }
  return {
    id: fallbackId,
    role,
    blocks,
    timestamp: createdAt,
    source: 'transcript'
  }
}
