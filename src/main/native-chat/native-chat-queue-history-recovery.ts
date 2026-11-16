import { isDeepStrictEqual } from 'node:util'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { readIdleNativeTurn } from '../native-session/native-session-history-recovery'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

export async function recoverNativeQueueHistory(input: {
  item: NativeChatQueueItem
  adapter: NativeSessionAdapter
  store: NativeChatMessageQueueStore
  now: () => Date
  isClosed: () => boolean
  onRecovered: (item: NativeChatQueueItem) => void
}) {
  const { item, adapter, store } = input
  if (input.isClosed()) {
    return null
  }
  const scopeKey = nativeChatQueueScopeKey(item)
  const scope = store.getScopeState(scopeKey)
  if (item.status === 'failed') {
    const state = await adapter
      .inspectExecutionState?.(item.binding, item.turnId)
      .catch(() => 'unverifiable')
    if (
      !input.isClosed() &&
      state === 'exited' &&
      scope?.state === 'unknown' &&
      isDeepStrictEqual(scope, store.getScopeState(scopeKey)) &&
      isDeepStrictEqual(item, store.get(item.id))
    ) {
      store.putScopeState(item, 'idle', input.now().toISOString(), item.turnId)
      input.onRecovered(item)
    }
    return null
  }
  const cancelled = item.errorCode === 'native_chat_cancel_pending'
  const result = cancelled
    ? {
        outcome:
          (await adapter.inspectExecutionState?.(item.binding, item.turnId)) === 'exited'
            ? ('cancelled' as const)
            : ('waiting' as const)
      }
    : await readIdleNativeTurn(
        adapter,
        item.binding,
        item.text,
        item.createdAt,
        input.now().getTime(),
        { turnId: item.turnId, unknownSince: item.unknownSince ?? item.updatedAt }
      )
  if (
    input.isClosed() ||
    !isDeepStrictEqual(item, store.get(item.id)) ||
    !isDeepStrictEqual(scope, store.getScopeState(scopeKey))
  ) {
    return null
  }
  if (result.outcome === 'completed') {
    return result
  }
  if (result.outcome === 'waiting') {
    return null
  }
  const retry = result.outcome === 'absent' && !item.historyRetried
  const updated: NativeChatQueueItem = {
    ...item,
    status: retry ? 'queued' : cancelled ? 'interrupted' : 'failed',
    ...(retry
      ? {
          historyRetried: true,
          unknownSince: undefined,
          turnId: undefined,
          finalMessageId: undefined
        }
      : {}),
    errorCode: retry || cancelled ? undefined : 'unverifiable',
    failureKind: retry || cancelled ? undefined : 'execution',
    awaitingApproval: false,
    updatedAt: input.now().toISOString()
  }
  store.put(updated)
  if (scope?.state === 'unknown' && (result.outcome === 'absent' || cancelled)) {
    store.putScopeState(item, 'idle', updated.updatedAt, item.turnId)
  }
  input.onRecovered(store.get(item.id)!)
  return null
}
