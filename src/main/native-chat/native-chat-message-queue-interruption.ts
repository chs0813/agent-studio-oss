import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { transitionOwnedNativeQueueItem } from './native-chat-message-queue-admission'
import {
  nativeChatQueueNeedsReview,
  isActiveNativeChatQueueStatus
} from '../../shared/native-chat-message-queue'
import { settleUnknownNativeQueueItem } from './native-chat-queue-durable-recovery'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import { nativeSteerStopNotice } from './native-chat-steer-notice'
import {
  nativeChatQueueScopeKey,
  type NativeChatMessageQueueStore
} from './native-chat-message-queue-store'

type InterruptionDeps = {
  store: NativeChatMessageQueueStore
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  emit: (scope: NativeChatQueueScope) => void
  requestDrain: (scopeKey: string) => void
  toolSnapshot?: (scopeKey: string) => { finished: string[]; running: string[] }
}

/** Asks the provider to stop the session's reply in progress; its own events settle the turn.
 *  `releaseUnverifiable` is the person's explicit decision to drop a message: after the stop
 *  attempt only a provably live execution keeps the chat paused. */
export async function abortNativeQueueScope(
  deps: InterruptionDeps,
  scope: NativeChatQueueScope,
  options: { releaseUnverifiable?: boolean } = {}
): Promise<void> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const adapter = deps.adapters.get(normalized.binding.agent)
  if (!adapter) {
    throw new Error('native_chat_queue_provider_unavailable')
  }
  const scopeKey = nativeChatQueueScopeKey(normalized)
  // Why first: an adapter may reject the running send inside abort(), and the dispatcher only
  // settles that rejection as a person's stop when it already sees the mark. Marked after,
  // the send became "unknown" and blocked the message that was meant to go next.
  const marked = new Date().toISOString()
  // Why a snapshot: the provider may report the stop while abort() is still pending, and the
  // drain then already sends the next message (Steer's). Only what ran before this stop is
  // settled here; settling "everything active" afterwards interrupted the steered message too.
  const stopping = new Set<string>()
  for (const item of deps.store.list(scopeKey)) {
    if (isActiveNativeChatQueueStatus(item.status) || item.status === 'unknown') {
      stopping.add(item.id)
    }
    if (isActiveNativeChatQueueStatus(item.status) && item.cancellationSource !== 'operator') {
      deps.store.put({ ...item, cancellationSource: 'operator', updatedAt: marked })
    }
  }
  const before = deps.store.getScopeState(scopeKey)
  await adapter.abort(normalized.binding).catch(() => undefined)
  // An accepted cancellation request is not proof that the provider stopped executing.
  const external = deps.store.getScopeState(scopeKey)
  const state =
    (await adapter
      .inspectExecutionState?.(normalized.binding, external?.turnId)
      .catch(() => 'unverifiable' as const)) ?? 'unverifiable'
  // Why: without the release, a turn-less unconfirmed message stays "cancel pending" forever and
  // blocks every later message, because nothing can ever prove that unknown turn exited.
  const idle = state === 'exited' || (options.releaseUnverifiable === true && state !== 'live')
  const now = new Date().toISOString()
  let startedSince = false
  for (const item of deps.store.list(scopeKey)) {
    if (!isActiveNativeChatQueueStatus(item.status) && item.status !== 'unknown') {
      continue
    }
    if (!stopping.has(item.id)) {
      startedSince = true
      continue
    }
    deps.store.put({
      ...item,
      status: idle ? 'interrupted' : item.status,
      errorCode: idle ? undefined : 'native_chat_cancel_pending',
      cancellationSource: 'operator',
      updatedAt: now
    })
  }
  // The session state now belongs to the message sent after the stop; it is left to its events.
  const sameTurn = external?.turnId === before?.turnId
  if (external && external.state !== 'idle' && !startedSince && sameTurn) {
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
  // Why: a reply Studio could not confirm ("unknown") blocks the session until reviewed; Steer
  // is the person replacing that reply, so it is stopped and settled like one in progress.
  const stopped = deps.store
    .list(scopeKey)
    .filter((entry) => isActiveNativeChatQueueStatus(entry.status) || entry.status === 'unknown')
  // The stopped Agent is told what it had done, so it checks half-finished work before going on.
  const running = stopped.some(
    (entry) => entry.status === 'submitted' || entry.status === 'working'
  )
  const tools = running ? deps.toolSnapshot?.(scopeKey) : undefined
  // Why: Steer is the person sending this now, so an Agent request held by the automatic-turn
  // reserve goes too; otherwise Steer on it silently does nothing.
  const { merge: _merge, steerWaitingFor: _waiting, ...steered } = item
  deps.store.put({
    ...steered,
    operatorAdmitted: true,
    ...(tools ? { interruptNotice: nativeSteerStopNotice(tools, 'operator') } : {})
  })
  deps.emit(normalized)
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
    await abortNativeQueueScope(owner, scope, { releaseUnverifiable: true })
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
