import { mergeNativeChatMessages } from '../../shared/native-chat-merge'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { hermesHistoryBlocks } from './hermes-history-blocks'

export type HermesHistoryCacheEntry = {
  messages: NativeChatMessage[]
  fetchedAt: number
}

export function textFromPayload(payload: Record<string, unknown> | undefined): string {
  const text = payload?.text ?? payload?.message ?? payload?.content
  return typeof text === 'string' ? text : ''
}

export function historyText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(historyText).filter(Boolean).join('')
  }
  if (!value || typeof value !== 'object') {
    return ''
  }
  const record = value as Record<string, unknown>
  return historyText(record.text ?? record.content ?? record.value)
}

export function historyMessages(
  binding: NativeSessionBinding,
  value: unknown
): NativeChatMessage[] {
  if (!Array.isArray(value)) {
    return []
  }
  let receiptTurnId: string | undefined
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      return []
    }
    const record = entry as Record<string, unknown>
    const role =
      record.role === 'user' ||
      record.role === 'assistant' ||
      record.role === 'tool' ||
      record.role === 'reasoning'
        ? record.role
        : null
    const text = historyText(record.content ?? record.message ?? record.text)
    if (role === 'user') {
      receiptTurnId =
        /^\[Studio message reference: (hermes-receipt:[a-zA-Z0-9_-]{1,200}); metadata only, do not echo\.\]\n\n/.exec(
          text
        )?.[1]
    }
    const blocks = hermesHistoryBlocks(record, text)
    if (!role || !blocks.length) {
      return []
    }
    const id = String(
      record.id ?? record.message_id ?? `hermes-history:${binding.sessionId}:${index}`
    )
    const rawTimestamp = record.timestamp
    const timestamp =
      typeof rawTimestamp === 'number'
        ? rawTimestamp
        : typeof rawTimestamp === 'string'
          ? Date.parse(rawTimestamp)
          : null
    return [
      {
        ...message(id, role, text, timestamp ?? undefined),
        blocks,
        ...(role === 'assistant' && receiptTurnId ? { turnId: receiptTurnId } : {})
      }
    ]
  })
}

export function message(
  id: string,
  role: NativeChatMessage['role'],
  text: string,
  timestamp = Date.now()
): NativeChatMessage {
  return { id, role, blocks: [{ type: 'text', text }], timestamp, source: 'hook', turnId: id }
}

export function appendCachedHistory(
  cache: Map<string, HermesHistoryCacheEntry>,
  binding: NativeSessionBinding,
  next: NativeChatMessage
): void {
  const current = cache.get(binding.sessionId)
  cache.set(binding.sessionId, {
    messages: mergeNativeChatMessages(current?.messages ?? [], [next]),
    fetchedAt: Date.now()
  })
}
