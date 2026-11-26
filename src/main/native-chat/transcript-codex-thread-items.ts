// Codex rollout item_completed tool records → the same rows the live app-server stream shows.

import type { NativeChatMessage } from '../../shared/native-chat-types'
import { asRecord, extractString } from '../ai-vault/session-scanner-values'
import { codexToolItemMessage } from '../native-session/codex-thread-item-message'

const ROLLOUT_TOOL_ITEM_TYPES: Record<string, string> = {
  CommandExecution: 'commandExecution',
  FileChange: 'fileChange',
  McpToolCall: 'mcpToolCall'
}

/** The rollout keeps the app-server item id (exec-…) but writes snake_case fields
 *  and the argv form of the command; map it onto the app-server item shape. */
export function codexRolloutToolItem(
  item: Record<string, unknown>,
  turnId: string | null,
  timestamp: number | null
): NativeChatMessage | null {
  const type = typeof item.type === 'string' ? ROLLOUT_TOOL_ITEM_TYPES[item.type] : undefined
  const id = extractString(item.id)
  if (!type || !id) {
    return null
  }
  const liveShape: Record<string, unknown> = {
    type,
    status: item.status,
    exitCode: item.exit_code ?? item.exitCode,
    aggregatedOutput: item.aggregated_output ?? item.aggregatedOutput,
    result: item.result,
    error: item.error,
    tool: item.tool,
    command: rolloutCommand(item.command),
    changes: rolloutChanges(item.changes),
    arguments: item.arguments
  }
  return codexToolItemMessage(liveShape, true, {
    id,
    ...(turnId ? { turnId } : {}),
    timestamp,
    source: 'transcript'
  })
}

/** `["/bin/zsh", "-lc", "<script>"]` is how the live stream's single command string is stored. */
function rolloutCommand(command: unknown): unknown {
  if (!Array.isArray(command) || !command.every((part) => typeof part === 'string')) {
    return command
  }
  if (command.length === 3 && (command[1] === '-lc' || command[1] === '-c')) {
    return command[2]
  }
  return command.join(' ')
}

/** The rollout keys changes by path; the live stream lists `{ path, kind, diff }`. */
function rolloutChanges(changes: unknown): unknown {
  const byPath = asRecord(changes)
  if (!byPath || Array.isArray(changes)) {
    return changes
  }
  return Object.entries(byPath).map(([path, value]) => {
    const change = asRecord(value) ?? {}
    const movePath = extractString(change.move_path)
    return {
      path,
      kind: { type: change.type, ...(movePath ? { move_path: movePath } : {}) },
      diff: change.unified_diff ?? change.content ?? ''
    }
  })
}
