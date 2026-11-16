import type { NativeChatMessage } from '../../shared/native-chat-types'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
function text(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(text).join('')
  }
  return record(value) ? text(value.text ?? value.content) : ''
}

/** An ACP edit call's diff content, in the shape the edit summaries read. */
function editInput(update: Record<string, unknown>): Record<string, unknown> | null {
  const diff = Array.isArray(update.content)
    ? update.content.find((item) => record(item) && item.type === 'diff')
    : undefined
  if (!record(diff) || typeof diff.path !== 'string' || typeof diff.newText !== 'string') {
    return null
  }
  return {
    ...(record(update.rawInput) ? update.rawInput : {}),
    file_path: diff.path,
    old_string: typeof diff.oldText === 'string' ? diff.oldText : '',
    new_string: diff.newText
  }
}

/** ACP thought/tool updates share one projector across Grok and OpenClaw. */
export class AcpStreamActivity {
  private thoughts = new Map<string, string>()
  private tools = new Map<string, NativeChatMessage>()
  segment = 0

  reset(): void {
    this.thoughts.clear()
    this.tools.clear()
    this.segment = 0
  }

  receive(params: Record<string, unknown> | undefined, turnId: string): NativeChatMessage | null {
    const nested = params?.update ?? params?.sessionUpdate
    const update = record(nested) ? nested : params
    if (!update) {
      return null
    }
    const kind = update.sessionUpdate ?? update.type
    const base = { timestamp: Date.now(), source: 'hook' as const, turnId }
    if (kind === 'agent_thought_chunk') {
      const id = `${turnId}:reasoning:${this.segment}`
      const next = `${this.thoughts.get(id) ?? ''}${text(update.content)}`
      this.thoughts.set(id, next)
      return { ...base, id, role: 'reasoning', blocks: [{ type: 'text', text: next }] }
    }
    if (kind === 'plan' && Array.isArray(update.entries)) {
      // ACP plans arrive whole each time; shown as the task list Claude's TodoWrite feeds.
      const todos = update.entries.filter(record).map((entry) => ({
        content: text(entry.content),
        status: entry.status
      }))
      return {
        ...base,
        id: `${turnId}:plan`,
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            callId: `${turnId}:plan`,
            name: 'TodoWrite',
            input: { todos },
            state: 'completed'
          }
        ]
      }
    }
    if (kind !== 'tool_call' && kind !== 'tool_call_update') {
      return null
    }
    if (typeof update.toolCallId !== 'string') {
      return null
    }
    const callId = update.toolCallId
    const previous = this.tools.get(callId)
    if (!previous) {
      this.segment += 1
    }
    const priorCall = previous?.blocks.find((block) => block.type === 'tool-call')
    const state =
      update.status === 'failed'
        ? ('failed' as const)
        : update.status === 'completed'
          ? ('completed' as const)
          : (priorCall?.state ?? ('running' as const))
    const output =
      text(update.content) ||
      (update.rawOutput === undefined
        ? ''
        : typeof update.rawOutput === 'string'
          ? update.rawOutput
          : JSON.stringify(update.rawOutput))
    const message: NativeChatMessage = {
      ...base,
      id: `${turnId}:tool:${callId}`,
      role: 'tool',
      blocks: [
        {
          type: 'tool-call',
          callId,
          name: typeof update.title === 'string' ? update.title : (priorCall?.name ?? 'tool'),
          // A later update without the diff keeps the edit the first one carried.
          input:
            editInput(update) ??
            (record(priorCall?.input) && 'new_string' in priorCall.input
              ? priorCall.input
              : undefined) ??
            update.rawInput ??
            priorCall?.input ??
            {},
          state
        },
        ...(output
          ? [{ type: 'tool-result' as const, callId, output, isError: state === 'failed' }]
          : (previous?.blocks.filter((block) => block.type === 'tool-result') ?? []))
      ]
    }
    this.tools.set(callId, message)
    return message
  }
}
