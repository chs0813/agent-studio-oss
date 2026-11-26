import { nativeChatQueueBlockingItem } from '../../shared/native-chat-message-queue'
import { recoverNativeQueueItem } from './native-chat-queue-durable-recovery'
import { settleNativeQueueMerges } from './native-chat-queue-merge-settlement'
import { releaseExitedNativeScope } from './native-chat-exited-release'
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
  if (settleNativeQueueMerges(deps.store, scopeKey, deps.now().toISOString())) {
    const changed = deps.store.list(scopeKey)[0]
    if (changed) {
      deps.onChange(changed)
    }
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
  // A restart leaves this session unconfirmed; release it once its process is proven gone.
  const releaseExited = async (scope: NativeChatQueueScope) => {
    if (await releaseExitedNativeScope(scope, deps)) {
      deps.onChange(scope)
      deps.requestDrain(scopeKey)
    }
  }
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
    await releaseExited(external.scope)
    return
  }
  if (external && external.state !== 'idle') {
    if (external.state === 'unknown') {
      await releaseExited(external.scope)
    }
    return
  }
  // A merged supplement is delivered by the turn it went into, never by a turn of its own.
  const queued = items.filter((item) => item.status === 'queued' && !item.merge)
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
    if (holder.state === 'unknown') {
      const held = deps.store
        .listScopeStates()
        .find(
          (entry) =>
            entry.state === 'unknown' &&
            entry.scope.binding.agent === holder.agent &&
            entry.scope.binding.sessionId === holder.sessionId
        )
      if (held) {
        await releaseExited(held.scope)
      }
    }
  } else if (next) {
    // Charged only now: a skipped request spends nothing.
    startNativeChatTurn(next)
    await deps.dispatch(next)
  }
}
