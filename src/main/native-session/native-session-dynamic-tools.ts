import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { refreshNativeToolSet } from './studio-session-tool-binding'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import type {
  NativeSessionToolResult,
  NativeSessionToolSet
} from '../../shared/native-session-tool-types'

type Registration = {
  binding: NativeSessionBinding
  tools: NativeSessionToolSet
  removeAbort: () => void
}
type Turn = {
  requestOrigin?: NativeSessionRequestOrigin
  id: string | null
  ready: Promise<string | null>
  resolve: (id: string | null) => void
  calls: Map<string, { intent: string; result: Promise<NativeSessionToolResult> }>
}
const denied = (text = 'native_tool_caller_denied'): NativeSessionToolResult => ({
  success: false,
  text
})

function isToolCallIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}

/** Only the existing stdio owner can supply a tool call's thread and turn identity. */
export class NativeSessionDynamicTools {
  private readonly registrations = new Map<string, Registration>()
  private readonly turns = new Map<string, Turn>()

  registeredTools(sessionId: string): NativeSessionToolSet | undefined {
    return this.registrations.get(sessionId)?.tools
  }

  register(binding: NativeSessionBinding, tools: NativeSessionToolSet): void {
    if (tools.signal?.aborted) {
      throw new Error('native_tool_registration_closed')
    }
    const previous = this.registrations.get(binding.sessionId)
    if (
      previous &&
      (previous.binding.managedAgentId !== binding.managedAgentId ||
        previous.binding.agent !== binding.agent)
    ) {
      throw new Error('native_tool_binding_conflict')
    }
    if (previous) {
      if (previous.tools === tools) {
        return
      }
      if (this.turns.has(binding.sessionId)) {
        throw new Error('native_tool_turn_busy')
      }
      if (refreshNativeToolSet(previous.tools, binding) !== tools) {
        throw new Error('native_tool_binding_conflict')
      }
      previous.removeAbort()
      this.registrations.delete(binding.sessionId)
    }
    const revoke = () => {
      this.end(binding.sessionId)
      this.registrations.delete(binding.sessionId)
    }
    tools.signal?.addEventListener('abort', revoke, { once: true })
    this.registrations.set(binding.sessionId, {
      binding: { ...binding },
      tools,
      removeAbort: () => tools.signal?.removeEventListener('abort', revoke)
    })
  }

  begin(binding: NativeSessionBinding, requestOrigin?: NativeSessionRequestOrigin): void {
    const registration = this.registrations.get(binding.sessionId)
    if (!registration) {
      return
    }
    if (this.turns.has(binding.sessionId)) {
      throw new Error('native_tool_turn_busy')
    }
    if (
      registration.binding.agent !== binding.agent ||
      registration.binding.managedAgentId !== binding.managedAgentId
    ) {
      throw new Error('native_tool_binding_conflict')
    }
    registration.binding = { ...binding }
    let resolve!: Turn['resolve']
    const ready = new Promise<string | null>((done) => {
      resolve = done
    })
    this.turns.set(binding.sessionId, {
      id: null,
      ready,
      resolve,
      calls: new Map(),
      ...(requestOrigin ? { requestOrigin: { ...requestOrigin } } : {})
    })
  }

  acknowledge(threadId: string, turnId: string): void {
    const turn = this.turns.get(threadId)
    if (turn) {
      turn.id = turnId
      turn.resolve(turnId)
    }
  }

  end(threadId: string, turnId?: string): void {
    const turn = this.turns.get(threadId)
    if (turn && (turnId === undefined || turn.id === turnId)) {
      this.turns.delete(threadId)
      turn.resolve(null)
    }
  }

  clear(): void {
    for (const threadId of this.turns.keys()) {
      this.end(threadId)
    }
    for (const registration of this.registrations.values()) {
      registration.removeAbort()
    }
    this.registrations.clear()
  }

  async call(params: Record<string, unknown>): Promise<NativeSessionToolResult> {
    const { threadId, turnId, callId, tool, namespace } = params
    if (
      !isToolCallIdentity(threadId) ||
      !isToolCallIdentity(turnId) ||
      !isToolCallIdentity(callId) ||
      !isToolCallIdentity(tool) ||
      (namespace != null && namespace !== '')
    ) {
      return denied()
    }
    const thread = threadId
    const registration = this.registrations.get(thread)
    const active = this.turns.get(thread)
    if (
      !registration ||
      !active ||
      !registration.tools.definitions.some((entry) => entry.name === tool)
    ) {
      return denied()
    }
    if ((await active.ready) !== turnId || this.turns.get(thread) !== active) {
      return denied()
    }
    const intent = JSON.stringify([tool, params.arguments])
    if (intent.length > 20_000) {
      return denied('native_tool_arguments_limit')
    }
    const existing = active.calls.get(callId)
    if (existing) {
      return existing.intent === intent ? existing.result : denied('native_tool_call_conflict')
    }
    if (active.calls.size >= 100) {
      return denied('native_tool_call_limit')
    }
    const result = Promise.resolve()
      .then(() => {
        if (this.turns.get(thread) !== active) {
          return denied()
        }
        return registration.tools.execute({
          binding: { ...registration.binding },
          turnId,
          callId,
          tool,
          arguments: params.arguments,
          ...(active.requestOrigin ? { requestOrigin: { ...active.requestOrigin } } : {}),
          isCurrent: () => this.turns.get(thread) === active
        })
      })
      .catch(() => denied('native_tool_execution_failed'))
    active.calls.set(callId, { intent, result })
    return result
  }
}
