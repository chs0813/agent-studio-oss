import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { transitionOwnedNativeQueueItem } from './native-chat-message-queue-admission'
import { nativeChatQueueNeedsReview } from '../../shared/native-chat-message-queue'
import { settleUnknownNativeQueueItem } from './native-chat-queue-durable-recovery'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import {
  nativeChatQueueScopeKey,
  type NativeChatMessageQueueStore
} from './native-chat-message-queue-store'

const ACTIVE: readonly NativeChatQueueItem['status'][] = ['dispatching', 'submitted', 'working']

type InterruptionDeps = {
  store: NativeChatMessageQueueStore
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  emit: (scope: NativeChatQueueScope) => void
  requestDrain: (scopeKey: string) => void
}

/** Asks the provider to stop the session's reply in progress; its own events settle the turn. */
export async function abortNativeQueueScope(
  deps: InterruptionDeps,
  scope: NativeChatQueueScope
): Promise<void> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const adapter = deps.adapters.get(normalized.binding.agent)
  if (!adapter) {
    throw new Error('native_chat_queue_provider_unavailable')
  }
  await adapter.abort(normalized.binding).catch(() => undefined)
  // An accepted cancellation request is not proof that the provider stopped executing.
  const scopeKey = nativeChatQueueScopeKey(normalized)
  const external = deps.store.getScopeState(scopeKey)
  const idle =
    (await adapter
      .inspectExecutionState?.(normalized.binding, external?.turnId)
      .catch(() => 'unverifiable')) === 'exited'
  const now = new Date().toISOString()
  for (const item of deps.store.list(scopeKey)) {
    if (ACTIVE.includes(item.status) || item.status === 'unknown') {
      deps.store.put({
        ...item,
        status: idle ? 'interrupted' : item.status,
        errorCode: idle ? undefined : 'native_chat_cancel_pending',
        cancellationSource: 'operator',
        updatedAt: now
      })
    }
  }
  if (external && external.state !== 'idle') {
    deps.store.putScopeState(normalized, idle ? 'idle' : 'unknown', now, external.turnId)
  }
  deps.emit(normalized)
  deps.requestDrain(scopeKey)
}

function scopedItem(
  deps: InterruptionDeps,
  scope: NativeChatQueueScope,
  itemId: string,
  statuses: readonly NativeChatQueueItem['status'][]
): NativeChatQueueItem {
  const item = deps.store.get(itemId)
  if (!item || nativeChatQueueScopeKey(item) !== nativeChatQueueScopeKey(scope)) {
    throw new Error('native_chat_queue_scope_conflict')
  }
  if (!statuses.includes(item.status)) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  return item
}

export async function abortNativeQueueItem(
  deps: InterruptionDeps,
  scope: NativeChatQueueScope,
  itemId: string
): Promise<void> {
  const item = scopedItem(deps, scope, itemId, ['submitted', 'working'])
  // Native terminal events own interruption; an abort request is not an exit receipt.
  await abortNativeQueueScope(deps, item)
}

/**
 * "Steer": a waiting message goes next, and the reply in progress (or one Studio could not
 * confirm) stops so it is sent now. Nothing is aborted when the session is already idle.
 */
export async function steerNativeQueueItem(
  deps: InterruptionDeps,
  scope: NativeChatQueueScope,
  itemId: string
): Promise<NativeChatQueueItem> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const scopeKey = nativeChatQueueScopeKey(normalized)
  const item = scopedItem(deps, normalized, itemId, ['queued'])
  deps.store.promote(scopeKey, itemId)
  deps.emit(normalized)
  // Why: a reply Studio could not confirm ("unknown") blocks the session until reviewed; Steer
  // is the person replacing that reply, so it is stopped and settled like one in progress.
  const stopped = deps.store
    .list(scopeKey)
    .filter((entry) => ACTIVE.includes(entry.status) || entry.status === 'unknown')
    .map((entry) => entry.id)
  const external = deps.store.getScopeState(scopeKey)?.state
  if (stopped.length > 0 || external === 'working' || external === 'unknown') {
    await abortNativeQueueScope(deps, normalized)
    // Lets the stopped send's own rejection land first, so it cannot re-block after this.
    await new Promise((resolve) => setImmediate(resolve))
  }
  deps.requestDrain(scopeKey)
  return item
}

export async function resolveUnknownNativeQueueItem(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope,
  itemId: string,
  resolution: 'completed' | 'interrupted' | 'not_sent'
): Promise<NativeChatQueueItem> {
  if (resolution === 'interrupted') {
    const original = owner.store.get(itemId)
    if (!original || nativeChatQueueScopeKey(original) !== nativeChatQueueScopeKey(scope)) {
      throw new Error('native_chat_queue_scope_conflict')
    }
    if (original.status !== 'unknown' && !nativeChatQueueNeedsReview(original)) {
      throw new Error('native_chat_queue_transition_conflict')
    }
    await abortNativeQueueScope(owner, scope)
    return owner.store.get(itemId)!
  }
  const item = transitionOwnedNativeQueueItem(
    owner,
    scope,
    itemId,
    nativeChatQueueNeedsReview(owner.store.get(itemId)) ? ['unknown', 'failed'] : ['unknown'],
    resolution === 'not_sent' ? 'failed' : resolution
  )
  settleUnknownNativeQueueItem(owner.store, item, resolution, owner.now().toISOString())
  if (resolution !== 'not_sent') {
    owner.requestDrain(nativeChatQueueScopeKey(scope))
  }
  return item
}
