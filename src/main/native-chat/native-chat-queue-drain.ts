import { holdNativeChatForQuota } from './native-chat-quota-admission'
import {
  nativeChatQueueBlockingItem,
  nativeChatQuotaOrderedItems
} from '../../shared/native-chat-message-queue'
import { recoverNativeQueueItem } from './native-chat-queue-durable-recovery'
import {
  canStartNativeChatTurn,
  NATIVE_CHAT_TURN_RETRY_MS,
  startNativeChatTurn
} from './native-chat-turn-admission'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import {
  findNativeChatFolderHolder,
  nativeChatFolderHoldExpiry,
  type NativeChatFolderWaiters
} from './native-chat-folder-lock'

export async function drainNativeChatQueue(
  scopeKey: string,
  deps: {
    store: NativeChatMessageQueueStore
    adapters: ReadonlyMap<string, NativeSessionAdapter>
    now: () => Date
    onChange: (scope: NativeChatQueueScope) => void
    folderWaiters: NativeChatFolderWaiters
    isClosed: () => boolean
    requestDrain: (scopeKey: string) => void
    dispatch: (item: NativeChatQueueItem) => Promise<void>
  }
): Promise<void> {
  if (deps.isClosed()) {
    return
  }
  const items = deps.store.list(scopeKey)
  const blocking = nativeChatQueueBlockingItem(items)
  if (blocking) {
    if (blocking.status === 'unknown') {
      await recoverNativeQueueItem({
        item: blocking,
        adapter: deps.adapters.get(blocking.binding.agent),
        store: deps.store,
        isClosed: deps.isClosed,
        now: deps.now,
        onRecovered: (recovered) => {
          deps.onChange(recovered)
          deps.requestDrain(scopeKey)
        }
      })
    }
    return
  }
  const external = deps.store.getScopeState(scopeKey)
  if (external?.state === 'unknown' && external.turnId) {
    const item = items.find(
      (entry) => entry.status === 'completed' && entry.turnId === external.turnId
    )
    await recoverNativeQueueItem({
      item: item ?? null,
      adapter: item ? deps.adapters.get(item.binding.agent) : undefined,
      store: deps.store,
      isClosed: () => deps.isClosed(),
      now: deps.now,
      onRecovered: (recovered) => {
        deps.onChange(recovered)
        deps.requestDrain(scopeKey)
      }
    })
    return
  }
  if (external && external.state !== 'idle') {
    return
  }
  const queued = nativeChatQuotaOrderedItems(items).filter((item) => item.status === 'queued')
  // A request the shared budget refuses waits in place; later items (the user's own) go ahead.
  const next = queued.find((item) => canStartNativeChatTurn(item))
  if (next !== queued[0]) {
    deps.folderWaiters.add(scopeKey, {
      at: deps.now().getTime() + NATIVE_CHAT_TURN_RETRY_MS,
      requestDrain: deps.requestDrain
    })
  }
  const holder = next ? findNativeChatFolderHolder(deps.store, next, deps.now().getTime()) : null
  if (holder) {
    const sameAgent =
      next?.origin?.kind === 'agent_direct' &&
      next.origin.direction === 'reply' &&
      !!next.binding.managedAgentId &&
      holder.managedAgentId === next.binding.managedAgentId
    const at = sameAgent ? null : nativeChatFolderHoldExpiry(holder)
    deps.folderWaiters.add(
      scopeKey,
      at === null ? undefined : { at, requestDrain: deps.requestDrain }
    )
  } else if (next) {
    if (
      !(await holdNativeChatForQuota(
        deps.store,
        next,
        deps.adapters.get(next.binding.agent),
        deps.onChange
      ))
    ) {
      // Charged only now: a quota-paused or skipped request spends nothing.
      startNativeChatTurn(next)
      await deps.dispatch(next)
    }
  }
}
