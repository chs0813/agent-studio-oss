import { isInterruptedStatusMessage } from '../../shared/native-chat-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { stripStudioPromptDecorations } from '../../shared/studio-prompt-decorations'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

export const NATIVE_UNKNOWN_DEADLINE_MS = 60 * 60_000

type HistoryResult =
  | { outcome: 'completed'; reply: string; messageId: string; turnId?: string }
  | { outcome: 'waiting' | 'absent' | 'unverifiable' }

const textOf = (message: NativeChatMessage) =>
  message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')

/** Absence authorizes one retry only after the original execution owner proves it idle. */
export async function readIdleNativeTurn(
  adapter: Pick<NativeSessionAdapter, 'inspectExecutionState' | 'readHistory'>,
  binding: NativeSessionBinding,
  text: string,
  startedAt: string,
  now: number,
  options: { turnId?: string; unknownSince?: string; contextText?: string } = {}
): Promise<HistoryResult> {
  const { turnId, unknownSince = startedAt, contextText = text } = options
  const pending = (): HistoryResult => ({
    outcome:
      now - Date.parse(unknownSince) >= NATIVE_UNKNOWN_DEADLINE_MS ? 'unverifiable' : 'waiting'
  })
  try {
    if (
      (await adapter.inspectExecutionState?.(binding, turnId)) !== 'exited' ||
      !adapter.readHistory
    ) {
      return pending()
    }
    const history = await adapter.readHistory(binding, Number.MAX_SAFE_INTEGER)
    if (!history || (await adapter.inspectExecutionState?.(binding, turnId)) !== 'exited') {
      return pending()
    }
    const relevant = history.flatMap((message, index) =>
      message.role === 'user' &&
      (message.timestamp === null || message.timestamp >= Date.parse(startedAt))
        ? [{ index, text: stripStudioPromptDecorations(textOf(message)).trim() }]
        : []
    )
    const matches = relevant.filter((message) => message.text.endsWith(text.trim()))
    if (matches.length > 1) {
      return pending()
    }
    const index = matches[0]?.index ?? -1
    if (index === -1) {
      return relevant.some((message) => message.text.includes(contextText.trim()))
        ? pending()
        : { outcome: 'absent' }
    }
    const following = history.slice(index + 1)
    const end = following.findIndex((message) => message.role === 'user')
    const replies = (end === -1 ? following : following.slice(0, end)).filter(
      (message) => message.role === 'assistant'
    )
    if (replies.some(isInterruptedStatusMessage)) {
      return pending()
    }
    const finals = replies.filter(
      (message) => message.phase !== 'commentary' && textOf(message).trim()
    )
    const last = finals.at(-1)
    return last
      ? {
          outcome: 'completed',
          reply: finals.map(textOf).join('\n'),
          messageId: last.id,
          turnId: history[index].turnId ?? last.turnId
        }
      : pending()
  } catch {
    return pending()
  }
}
