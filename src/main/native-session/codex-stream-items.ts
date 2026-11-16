import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'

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
    const partId = `${id}:${part}:${typeof index === 'number' ? index : 0}`
    const textKey = `${key}:${partId}`
    const next = `${values.get(textKey) ?? ''}${typeof params.delta === 'string' ? params.delta : ''}`
    values.set(textKey, next)
    return { ...base, id: partId, role: 'reasoning', blocks: [{ type: 'text', text: next }] }
  }
  if (item?.type === 'reasoning') {
    // Summary parts have independent identities in the delta protocol.
    return null
  }
  if (!item || !['commandExecution', 'fileChange', 'mcpToolCall'].includes(String(item.type))) {
    return null
  }
  values.set(`${key}:tool`, JSON.stringify(item))
  const failed =
    item.status === 'failed' ||
    item.status === 'declined' ||
    (typeof item.exitCode === 'number' && item.exitCode !== 0)
  const completed = method === 'item/completed'
  const output = item.aggregatedOutput ?? item.result ?? item.error
  return {
    ...base,
    id,
    role: 'tool',
    blocks: [
      {
        type: 'tool-call',
        callId: id,
        name:
          item.type === 'commandExecution'
            ? 'shell'
            : item.type === 'fileChange'
              ? 'edit'
              : typeof item.tool === 'string'
                ? item.tool
                : 'mcp',
        input: item.command ?? item.changes ?? item.arguments ?? {},
        state: failed ? 'failed' : completed ? 'completed' : 'running'
      },
      ...(output == null
        ? []
        : [
            {
              type: 'tool-result' as const,
              callId: id,
              output: typeof output === 'string' ? output : JSON.stringify(output),
              isError: failed
            }
          ])
    ]
  }
}

export function codexReasoningSnapshots(
  params: Record<string, unknown>,
  turnId: string
): NativeChatMessage[] {
  const item = record(params.item) ? params.item : undefined
  if (item?.type !== 'reasoning' || typeof item.id !== 'string') {
    return []
  }
  const itemId = item.id
  return ['summary', 'content'].flatMap((part) => {
    const parts = item[part]
    return Array.isArray(parts)
      ? parts.flatMap((text, index) =>
          typeof text === 'string' && text
            ? [
                {
                  id: `${itemId}:${part}:${index}`,
                  role: 'reasoning' as const,
                  blocks: [{ type: 'text' as const, text }],
                  source: 'hook' as const,
                  timestamp: Date.now(),
                  turnId
                }
              ]
            : []
        )
      : []
  })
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
