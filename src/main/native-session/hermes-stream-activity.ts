import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import type { HermesGatewayState } from './hermes-gateway-support'
import { textFromPayload } from './hermes-history-messages'
import { hermesToolFailed } from './hermes-tool-status'

export const HERMES_STREAM_EVENTS = [
  'message.delta',
  'message.interim',
  'message.complete',
  'session.usage',
  'error',
  'reasoning.delta',
  'tool.start',
  'tool.complete'
]

export function publishHermesActivity(
  state: HermesGatewayState,
  binding: NativeSessionBinding,
  activity: NativeChatMessage,
  turnId: string
): void {
  if (
    activity.blocks.some((block) => block.type === 'tool-call' && block.state === 'running') &&
    state.assistantText.get(binding.sessionId)
  ) {
    publishHermesInterim(state, binding, turnId, state.assistantText.get(binding.sessionId) ?? '')
  }
  state.appendHistory(binding, activity)
  state.emit({
    binding,
    message: activity,
    lifecycle: { state: 'working', turnId, timestamp: Date.now() }
  })
}

export function hermesAssistantMessage(
  state: HermesGatewayState,
  turnId: string,
  text: string,
  phase?: NativeChatMessage['phase']
): NativeChatMessage {
  const segment = state.assistantText.get(`${turnId}:segment`)
  return {
    id: `${turnId}:assistant${segment ? `:${segment}` : ''}`,
    role: 'assistant',
    blocks: [{ type: 'text', text }],
    phase,
    turnId,
    timestamp: Date.now(),
    source: 'hook'
  }
}

export function publishHermesInterim(
  state: HermesGatewayState,
  binding: NativeSessionBinding,
  turnId: string,
  text: string
): void {
  const message = hermesAssistantMessage(state, turnId, text, 'commentary')
  state.appendHistory(binding, message)
  state.emit({ binding, message, lifecycle: { state: 'working', turnId, timestamp: Date.now() } })
  state.assistantText.set(binding.sessionId, '')
  const segment = Number(state.assistantText.get(`${turnId}:segment`) ?? 0) + 1
  state.assistantText.set(`${turnId}:segment`, String(segment))
}

export function completeHermesStream(
  state: HermesGatewayState,
  binding: NativeSessionBinding,
  turnId: string,
  payload: Record<string, unknown> | undefined,
  contextUsage?: NativeChatContextUsage
): void {
  const interrupted = payload?.status === 'interrupted' || payload?.status === 'error'
  const message = hermesAssistantMessage(
    state,
    turnId,
    textFromPayload(payload) || state.assistantText.get(binding.sessionId) || '',
    interrupted ? undefined : 'final_answer'
  )
  state.appendHistory(binding, message)
  state.turnIds.delete(binding.sessionId)
  for (const key of [binding.sessionId, `${turnId}:reasoning`, `${turnId}:segment`]) {
    state.assistantText.delete(key)
  }
  state.emit({
    binding,
    message,
    ...(contextUsage ? { contextUsage } : {}),
    ...(payload?.status === 'error'
      ? { error: typeof payload.error === 'string' ? payload.error : 'Hermes reported an error' }
      : {}),
    lifecycle: { state: interrupted ? 'interrupted' : 'completed', turnId, timestamp: Date.now() }
  })
}

/** Project only displayable native events, retaining the native tool identity. */
export function hermesStreamActivity(
  kind: string,
  payload: Record<string, unknown> | undefined,
  turnId: string,
  text: Map<string, string>
): NativeChatMessage | null {
  if (!payload) {
    return null
  }
  const base = { timestamp: Date.now(), source: 'hook' as const, turnId }
  if (kind === 'reasoning.delta') {
    const id = `${turnId}:reasoning`
    const next = `${text.get(id) ?? ''}${typeof payload.text === 'string' ? payload.text : ''}`
    text.set(id, next)
    return { ...base, id, role: 'reasoning', blocks: [{ type: 'text', text: next }] }
  }
  if (kind !== 'tool.start' && kind !== 'tool.complete') {
    return null
  }
  if (typeof payload.tool_id !== 'string') {
    return null
  }
  const callId = payload.tool_id
  const completed = kind === 'tool.complete'
  const isError =
    payload.is_error === true || payload.error === true || hermesToolFailed(payload.result)
  return {
    ...base,
    id: `${turnId}:tool:${callId}`,
    role: 'tool',
    blocks: [
      {
        type: 'tool-call',
        callId,
        name: typeof payload.name === 'string' ? payload.name : 'tool',
        input: payload.args ?? payload.context ?? {},
        state: completed ? (isError ? 'failed' : 'completed') : 'running'
      },
      ...(completed
        ? [
            {
              type: 'tool-result' as const,
              callId,
              output:
                typeof payload.result === 'string'
                  ? payload.result
                  : JSON.stringify(payload.result ?? ''),
              isError
            }
          ]
        : [])
    ]
  }
}
