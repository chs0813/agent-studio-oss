import type { NativeChatMessage, NativeChatSource } from '../../shared/native-chat-types'

export const CODEX_TOOL_ITEM_TYPES = ['commandExecution', 'fileChange', 'mcpToolCall'] as const

type CodexToolItemBase = {
  id: string
  turnId?: string
  timestamp: number | null
  source: NativeChatSource
}

/** One row per Codex tool item, built the same way for the live app-server stream
 *  and the rollout's item_completed record, so the transcript copy replaces the
 *  live copy by id instead of appearing beside it. */
export function codexToolItemMessage(
  item: Record<string, unknown>,
  completed: boolean,
  base: CodexToolItemBase
): NativeChatMessage {
  const failed =
    item.status === 'failed' ||
    item.status === 'declined' ||
    (typeof item.exitCode === 'number' && item.exitCode !== 0)
  const output = item.aggregatedOutput ?? item.result ?? item.error
  const { id, turnId, timestamp, source } = base
  return {
    id,
    timestamp,
    source,
    ...(turnId ? { turnId } : {}),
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

/** Codex reasoning is one provider item whose summary (or raw content) arrives in
 *  indexed parts; the rollout stores the same item once, joined by newlines. */
export function codexReasoningText(parts: {
  summary: readonly string[]
  content: readonly string[]
}): string {
  const summary = parts.summary.filter(Boolean)
  return (summary.length ? summary : parts.content.filter(Boolean)).join('\n')
}
