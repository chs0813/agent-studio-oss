import type { NativeChatBlock } from '../../shared/native-chat-types'
import { hermesToolFailed } from './hermes-tool-status'
import { toolResultOutput } from '../native-chat/transcript-record-blocks'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
function argumentsValue(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value ?? {}
  }
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

/** Read Hermes' durable tool and reasoning fields rather than fabricating history from live state. */
export function hermesHistoryBlocks(row: Record<string, unknown>, text: string): NativeChatBlock[] {
  if (row.role === 'tool') {
    const isError = row.is_error === true || hermesToolFailed(row.content)
    const output = text || (row.content === undefined ? '' : toolResultOutput(row.content))
    return [
      {
        type: 'tool-call',
        name:
          typeof row.name === 'string'
            ? row.name
            : typeof row.tool_name === 'string'
              ? row.tool_name
              : 'tool',
        input: row.args ?? row.context ?? {},
        ...(typeof row.tool_call_id === 'string' ? { callId: row.tool_call_id } : {}),
        state: isError ? 'failed' : 'completed'
      },
      ...(output
        ? [
            {
              type: 'tool-result' as const,
              output,
              isError,
              ...(typeof row.tool_call_id === 'string' ? { callId: row.tool_call_id } : {})
            }
          ]
        : [])
    ]
  }
  const blocks: NativeChatBlock[] = []
  const reasoning = row.reasoning_content ?? row.reasoning
  if (typeof reasoning === 'string' && reasoning) {
    blocks.push({ type: 'text', text: reasoning, presentation: 'reasoning' })
  }
  if (text) {
    blocks.push({ type: 'text', text })
  }
  if (Array.isArray(row.tool_calls)) {
    for (const call of row.tool_calls) {
      if (!record(call) || !record(call.function) || typeof call.function.name !== 'string') {
        continue
      }
      blocks.push({
        type: 'tool-call',
        name: call.function.name,
        input: argumentsValue(call.function.arguments),
        ...(typeof call.id === 'string' ? { callId: call.id } : {})
      })
    }
  }
  return blocks
}
