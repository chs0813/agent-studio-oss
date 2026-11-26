import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'

type Call = { label: string; state: 'running' | 'completed' | 'failed' }

const MAX_LABEL = 40

/** The tool's name only: its input (a whole shell command) is not for the stop notice. */
function toolLabel(name: string): string {
  return name.length > MAX_LABEL ? `${name.slice(0, MAX_LABEL - 1)}…` : name
}

/**
 * Which tool calls of the reply in progress have finished and which still run, from the
 * provider's own tool-call events. A stop is only safe between tool calls: aborting while a
 * command runs could leave its work half done.
 */
export class NativeChatToolActivityTracker {
  private readonly scopes = new Map<string, Map<string, Call>>()

  /** A new send starts a new reply; earlier calls belong to the previous one. */
  reset(scopeKey: string): void {
    this.scopes.delete(scopeKey)
  }

  /** True when this event changed a tool call's state. */
  observe(event: NativeSessionEvent): boolean {
    const messages: NativeChatMessage[] = [
      ...(event.messages ?? []),
      ...(event.message ? [event.message] : [])
    ]
    const scopeKey = nativeChatQueueScopeKey({ hostKey: 'local', binding: event.binding })
    let changed = false
    for (const message of messages) {
      for (const block of message.blocks ?? []) {
        if (block.type === 'tool-call' && block.callId) {
          const calls = this.scopes.get(scopeKey) ?? new Map<string, Call>()
          this.scopes.set(scopeKey, calls)
          const prior = calls.get(block.callId)
          const state = block.state ?? prior?.state ?? 'running'
          if (prior?.state !== state) {
            changed = true
          }
          calls.set(block.callId, { label: toolLabel(block.name), state })
        } else if (block.type === 'tool-result' && block.callId) {
          const call = this.scopes.get(scopeKey)?.get(block.callId)
          if (call && call.state === 'running') {
            call.state = block.isError ? 'failed' : 'completed'
            changed = true
          }
        }
      }
    }
    if (event.lifecycle && event.lifecycle.state !== 'working') {
      // The turn ended: nothing it started is still running.
      for (const call of this.scopes.get(scopeKey)?.values() ?? []) {
        if (call.state === 'running') {
          call.state = 'completed'
          changed = true
        }
      }
    }
    return changed
  }

  snapshot(scopeKey: string): { finished: string[]; running: string[] } {
    const calls = [...(this.scopes.get(scopeKey)?.values() ?? [])]
    return {
      finished: calls.filter((call) => call.state !== 'running').map((call) => call.label),
      running: calls.filter((call) => call.state === 'running').map((call) => call.label)
    }
  }
}
