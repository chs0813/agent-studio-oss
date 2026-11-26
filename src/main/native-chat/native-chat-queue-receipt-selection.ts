import { NativeSessionTurnInterruptedError } from '../native-session/native-session-turn-interruption'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'

/** Accepted durable-history IDs finish through lifecycle events, unlike terminal promises. */
export function nativeChatQueueReceiptSelection(adapter: NativeSessionAdapter) {
  const durable = adapter.turnCorrelation === 'durable_history'
  const terminal = !!adapter.sendWithReceipt && !adapter.supportsTurnStartReceipt && !durable
  return {
    terminal,
    send: (terminal || durable) && adapter.sendWithReceipt ? adapter.sendWithReceipt : adapter.send
  }
}

export function nativeChatQueueInterruptedReceipt(
  adapter: NativeSessionAdapter,
  error: unknown,
  early: ReadonlyMap<string, NativeSessionEvent> | undefined
): NativeSessionEvent | undefined {
  if (!(error instanceof NativeSessionTurnInterruptedError)) {
    return undefined
  }
  const event = early?.get(error.turnId)
  // Why: a quota-ended turn must keep its quota_exhausted mark (held until reset or account
  // switch) even when pre-execution cannot be proven; a generic dispatch failure dropped it.
  return (adapter.exactSessionTurn || event?.quotaExhausted) &&
    event?.lifecycle?.state === 'interrupted'
    ? event
    : undefined
}

/** Only the verified durable completion can certify a final for later cold reads. */
export function nativeChatQueueFinalId(
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  event: NativeSessionEvent,
  item: NativeChatQueueItem
): string | undefined {
  return adapters.get(item.binding.agent)?.turnCorrelation === 'durable_history' &&
    event.lifecycle?.state === 'completed' &&
    event.message?.role === 'assistant' &&
    event.message.turnId === item.turnId &&
    event.message.id &&
    event.correlation !== 'session'
    ? event.message.id
    : item.finalMessageId
}
