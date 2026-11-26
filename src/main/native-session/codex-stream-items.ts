import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import {
  CODEX_TOOL_ITEM_TYPES,
  codexReasoningText,
  codexToolItemMessage
} from './codex-thread-item-message'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/** App-server items use provider identity; deltas and completed snapshots replace in place. */
export function codexStreamItem(
  method: string,
  params: Record<string, unknown>,
  threadId: string,
  turnId: string,
  values: Map<string, string>
): NativeChatMessage | null {
  let item = record(params.item) ? params.item : undefined
  const id =
    typeof item?.id === 'string'
      ? item.id
      : typeof params.itemId === 'string'
        ? params.itemId
        : undefined
  if (!id) {
    return null
  }
  const key = `${threadId}:${turnId}:${id}`
  const base = { timestamp: Date.now(), source: 'hook' as const, turnId }
  if (method === 'item/commandExecution/outputDelta') {
    const cached: unknown = JSON.parse(values.get(`${key}:tool`) ?? 'null')
    if (!record(cached)) {
      return null
    }
    item = {
      ...cached,
      aggregatedOutput: `${typeof cached.aggregatedOutput === 'string' ? cached.aggregatedOutput : ''}${typeof params.delta === 'string' ? params.delta : ''}`
    }
  }
  if (item?.type === 'agentMessage') {
    if (item.phase === 'commentary' || item.phase === 'final_answer') {
      values.set(`${key}:phase`, item.phase)
    }
    if (typeof item.text !== 'string' || !item.text) {
      return null
    }
    values.set(key, item.text)
    return {
      ...base,
      id,
      role: 'assistant',
      blocks: [{ type: 'text', text: item.text }],
      ...(item.phase === 'commentary' || item.phase === 'final_answer' ? { phase: item.phase } : {})
    }
  }
  if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
    const part = method === 'item/reasoning/summaryTextDelta' ? 'summary' : 'content'
    const index = part === 'summary' ? params.summaryIndex : params.contentIndex
    const parts = reasoningParts(values.get(`${key}:reasoning`))
    const at = typeof index === 'number' && index >= 0 ? index : 0
    parts[part][at] =
      `${parts[part][at] ?? ''}${typeof params.delta === 'string' ? params.delta : ''}`
    values.set(`${key}:reasoning`, JSON.stringify(parts))
    const text = codexReasoningText(parts)
    // The rollout records this item once under its provider id; streaming under the
    // same id lets that record replace this row instead of sitting beside it.
    return text ? { ...base, id, role: 'reasoning', blocks: [{ type: 'text', text }] } : null
  }
  if (item?.type === 'reasoning') {
    // Completed reasoning is emitted by emitCodexReasoningSnapshots.
    return null
  }
  const itemType = item?.type
  if (!item || !CODEX_TOOL_ITEM_TYPES.some((type) => type === itemType)) {
    return null
  }
  values.set(`${key}:tool`, JSON.stringify(item))
  return codexToolItemMessage(item, method === 'item/completed', { ...base, id })
}

function reasoningParts(raw: string | undefined): { summary: string[]; content: string[] } {
  const parsed: unknown = JSON.parse(raw ?? 'null')
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.map((entry) => (typeof entry === 'string' ? entry : '')) : []
  return record(parsed)
    ? { summary: strings(parsed.summary), content: strings(parsed.content) }
    : { summary: [], content: [] }
}

export function codexReasoningSnapshots(
  params: Record<string, unknown>,
  turnId: string
): NativeChatMessage[] {
  const item = record(params.item) ? params.item : undefined
  if (item?.type !== 'reasoning' || typeof item.id !== 'string') {
    return []
  }
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  const text = codexReasoningText({
    summary: strings(item.summary),
    content: strings(item.content)
  })
  return text
    ? [
        {
          id: item.id,
          role: 'reasoning',
          blocks: [{ type: 'text', text }],
          source: 'hook',
          timestamp: Date.now(),
          turnId
        }
      ]
    : []
}

export function emitCodexReasoningSnapshots(
  params: Record<string, unknown>,
  turnId: string,
  binding: NativeSessionBinding,
  emit: (event: NativeSessionEvent) => void
): void {
  const nativeTurnId = typeof params.turnId === 'string' ? params.turnId : turnId
  for (const message of codexReasoningSnapshots(params, nativeTurnId)) {
    emit({
      binding,
      message,
      lifecycle: { state: 'working', turnId: nativeTurnId, timestamp: Date.now() }
    })
  }
}

export function clearCodexTurnStream(
  values: Map<string, string>,
  threadId: string,
  turnId: string
): void {
  const prefix = `${threadId}:${turnId}:`
  for (const key of values.keys()) {
    if (key.startsWith(prefix)) {
      values.delete(key)
    }
  }
}
