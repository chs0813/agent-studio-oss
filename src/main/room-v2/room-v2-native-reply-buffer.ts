import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'

const MAX_ENTRIES = 64
export const ROOM_NATIVE_REPLY_MAX_CHARS = 12_000
const TRUNCATED_MARKER = '\n\n…（回复过长，已截断）'

/**
 * Keep bounded assistant text only; terminal correlation remains owned by the turn.
 * Long turns never fail delivery: superseded candidates are pruned as activity
 * advances, and the published body is capped instead of rejected.
 */
export class RoomV2NativeReplyBuffer {
  private readonly texts = new Map<
    string,
    { text: string; phase?: NativeChatMessage['phase']; sequence: number }
  >()
  private activityEnd = 0
  private sequence = 0

  append(frame: NativeSessionEvent): void {
    if (frame.message?.role !== 'assistant') {
      if (frame.message?.role === 'tool' || frame.message?.role === 'reasoning') {
        this.activityEnd = ++this.sequence
        this.prune()
      }
      return
    }
    const text = frame.message.blocks
      .flatMap((block) =>
        block.type === 'text' && block.presentation !== 'reasoning' ? [block.text] : []
      )
      .join('\n')
    this.texts.set(frame.message.id, {
      text: text.slice(0, ROOM_NATIVE_REPLY_MAX_CHARS + 1),
      phase: frame.message.phase,
      sequence: ++this.sequence
    })
    if (
      frame.message.phase === 'commentary' ||
      frame.message.blocks.some((block) => block.type === 'tool-call')
    ) {
      this.activityEnd = this.sequence
    }
    this.prune()
  }

  get body(): string {
    const entries = [...this.texts.values()]
    const selected = entries.some((entry) => entry.phase === 'final_answer')
      ? entries.filter((entry) => entry.phase === 'final_answer')
      : entries.filter((entry) => entry.sequence > this.activityEnd && entry.phase !== 'commentary')
    const body = selected
      .map((entry) => entry.text)
      .join('\n\n')
      .trim()
    return body.length > ROOM_NATIVE_REPLY_MAX_CHARS
      ? `${body.slice(0, ROOM_NATIVE_REPLY_MAX_CHARS - TRUNCATED_MARKER.length).trimEnd()}${TRUNCATED_MARKER}`
      : body
  }

  clear(): void {
    this.texts.clear()
    this.activityEnd = 0
    this.sequence = 0
  }

  private prune(): void {
    // Non-final text before the latest activity can never be published.
    for (const [id, entry] of this.texts) {
      if (entry.sequence <= this.activityEnd && entry.phase !== 'final_answer') {
        this.texts.delete(id)
      }
    }
    for (const id of this.texts.keys()) {
      if (this.texts.size <= MAX_ENTRIES) {
        break
      }
      this.texts.delete(id)
    }
  }
}
