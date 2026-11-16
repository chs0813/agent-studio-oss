import type { NativeChatMessage } from '../../shared/native-chat-types'
import { asRecord, extractString, parseJsonObject } from '../ai-vault/session-scanner-values'
import { decodeCodexTranscriptLine } from './transcript-line-decoders-codex'
import {
  CODEX_EVENT_TURN_ABORTED,
  CODEX_EVENT_TURN_COMPLETE,
  CODEX_EVENT_TURN_STARTED
} from './transcript-turn-markers'

/** Reconstruct native turn membership in one full, ordered rollout read. */
export function createCodexTranscriptTurnDecoder(): (
  line: string,
  fallbackId: string
) => NativeChatMessage | null {
  let activeTurnId: string | null = null
  return (line, fallbackId) => {
    const record = parseJsonObject(line)
    const payload = asRecord(record?.payload)
    if (record?.type === 'session_meta') {
      activeTurnId = null
    } else if (
      record?.type === 'turn_context' ||
      (record?.type === 'event_msg' && payload?.type === CODEX_EVENT_TURN_STARTED)
    ) {
      activeTurnId = extractString(payload?.turn_id)
    } else if (
      record?.type === 'event_msg' &&
      (payload?.type === CODEX_EVENT_TURN_COMPLETE || payload?.type === CODEX_EVENT_TURN_ABORTED)
    ) {
      activeTurnId = null
    }
    const message = decodeCodexTranscriptLine(line, fallbackId)
    if (!message) {
      return null
    }
    // Canonical item_completed rows carry their own native identity. Old response
    // rows require an explicit enclosing native turn; never infer it from prose.
    const turnId = extractString(payload?.turn_id) ?? activeTurnId
    return turnId ? { ...message, turnId } : message
  }
}
