import type { AgentChatChange } from './agent-chat-changes'
import type { NativeChatTaskList } from './native-chat-task-list'
import type { NativeChatMessage } from './native-chat-types'

/** What the chat on screen hands the right sidebar, keyed by its tab id. */
export type AgentChatWorkSnapshot = {
  tabId: string
  items: AgentChatWorkItem[]
  tasks: NativeChatTaskList | null
  changes: AgentChatChange[]
}

export type AgentChatWorkItem = {
  id: string
  kind: 'subagent' | 'command'
  title: string
  /** Running until the provider returns a result for the call. Background work (a
   *  `run_in_background` command or an async sub-agent) ends with the CLI's task
   *  notification; `started` remains only when that notice is not in the record. */
  state: 'running' | 'completed' | 'failed' | 'started'
  startedAt: number | null
}

const SUBAGENT_TOOLS = new Set(['Task', 'Agent', 'spawn_agent'])
const MAX_ITEMS = 12
/** Matches the main process's limit: a call silent longer than this is no longer shown running. */
const OUTLIVED_RECENT_MS = 30 * 60_000

function record(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null
    ? Object.fromEntries(Object.entries(input))
    : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Sub-agents and background commands an Agent started, read from its own chat record:
 * a sub-agent call runs until its result arrives; a background command (Claude's
 * `run_in_background`) is shown as started. Newest first, running first.
 */
const NOTICE = /<tool-use-id>([^<]+)<\/tool-use-id>[\s\S]*?<status>([^<]+)<\/status>/gu

/** Final states the CLI reported for background work, by the call that started it. */
function backgroundEnds(
  messages: readonly NativeChatMessage[]
): Map<string, 'completed' | 'failed'> {
  const ends = new Map<string, 'completed' | 'failed'>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type !== 'text' || !block.text.includes('<task-notification>')) {
        continue
      }
      for (const [, callId, status] of block.text.matchAll(NOTICE)) {
        ends.set(callId.trim(), status.trim() === 'completed' ? 'completed' : 'failed')
      }
    }
  }
  return ends
}

/**
 * Calls still running after their turn moved on: the agent answered after starting them, or a
 * later turn began. Why: Antigravity runs a long command in the background and ends its turn
 * "waiting for task-4070"; nothing showed that command, so the idle chat looked abandoned.
 */
function outlivedCalls(messages: readonly NativeChatMessage[], now: number): Set<string> {
  const ended = new Set<string>()
  const running = new Map<string, string | undefined>()
  const outlived = new Set<string>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool-result' && block.callId) {
        ended.add(block.callId)
      } else if (block.type === 'tool-call' && block.callId && block.state !== 'running') {
        ended.add(block.callId)
      }
    }
  }
  for (const message of messages) {
    const narrates = message.role === 'assistant' && message.blocks.some((b) => b.type === 'text')
    for (const [callId, turnId] of running) {
      if (turnId !== message.turnId || narrates) {
        outlived.add(callId)
        running.delete(callId)
      }
    }
    for (const block of message.blocks) {
      const recent = message.timestamp !== null && now - message.timestamp < OUTLIVED_RECENT_MS
      if (block.type === 'tool-call' && block.callId && block.state === 'running' && recent) {
        if (!ended.has(block.callId)) {
          running.set(block.callId, message.turnId)
        }
      }
    }
  }
  return outlived
}

export function deriveAgentChatWork(
  messages: readonly NativeChatMessage[],
  now = Date.now()
): AgentChatWorkItem[] {
  const outlived = outlivedCalls(messages, now)
  const results = new Map<string, boolean>()
  // A sub-agent started in the background answers at once; its result only says it launched.
  const launched = new Set<string>()
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool-result' && block.callId) {
        results.set(block.callId, block.isError === true)
        if (/async agent launched|running in the background/iu.test(block.output)) {
          launched.add(block.callId)
        }
      }
    }
  }
  const ends = backgroundEnds(messages)
  const items: AgentChatWorkItem[] = []
  for (const message of messages) {
    for (const [index, block] of message.blocks.entries()) {
      if (block.type !== 'tool-call') {
        continue
      }
      const input = record(block.input)
      const id = block.callId ?? `${message.id}:${index}`
      const finished = block.callId ? results.get(block.callId) : undefined
      const state =
        block.state === 'failed' || finished === true
          ? 'failed'
          : block.state === 'completed' || finished === false
            ? 'completed'
            : 'running'
      const ended = block.callId ? ends.get(block.callId) : undefined
      if (SUBAGENT_TOOLS.has(block.name)) {
        items.push({
          id,
          kind: 'subagent',
          title:
            text(input.description) ??
            text(input.subagent_type) ??
            text(input.prompt)?.slice(0, 80) ??
            block.name,
          state:
            ended ??
            (block.callId && launched.has(block.callId) && state !== 'failed' ? 'running' : state),
          startedAt: message.timestamp
        })
      } else if (block.name === 'Bash' && input.run_in_background === true) {
        items.push({
          id,
          kind: 'command',
          title: text(input.description) ?? text(input.command)?.slice(0, 80) ?? block.name,
          state: ended ?? (state === 'failed' ? 'failed' : 'started'),
          startedAt: message.timestamp
        })
      } else if (block.callId && outlived.has(block.callId)) {
        items.push({
          id,
          kind: 'command',
          title: text(input.description) ?? text(input.command)?.slice(0, 80) ?? block.name,
          state: 'running',
          startedAt: message.timestamp
        })
      }
    }
  }
  const rank = (item: AgentChatWorkItem) => (item.state === 'running' ? 0 : 1)
  return items
    .toReversed()
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_ITEMS)
}
