import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import { recordNativeQueueReconciliation } from './native-chat-queue-durable-recovery'
import { isDeepStrictEqual } from 'node:util'
import type {
  NativeSessionAdapter,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

/** A failed probe or changed scope cannot authorize releasing an external execution. */
export async function inspectExternalNativeExecution(
  scope: NativeChatQueueScope,
  store: NativeChatMessageQueueStore,
  adapter: NativeSessionAdapter | undefined,
  isClosed: () => boolean
): Promise<NativeSessionExecutionState> {
  const key = nativeChatQueueScopeKey(scope)
  const original = store.getScopeState(key)
  if (original?.state !== 'unknown') {
    throw new Error('native_chat_queue_external_not_unknown')
  }
  let state: NativeSessionExecutionState = 'unverifiable'
  try {
    state =
      (await adapter?.inspectExecutionState?.(scope.binding, original.turnId)) ?? 'unverifiable'
  } catch {
    // A disconnected execution owner is not evidence of process exit.
  }
  if (isClosed() || !isDeepStrictEqual(original, store.getScopeState(key))) {
    throw new Error('native_chat_external_execution_changed')
  }
  return state
}

export function reviewExternalNativeQueue(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope
) {
  const normalized = normalizeNativeChatQueueScope(scope)
  return inspectExternalNativeExecution(
    normalized,
    owner.store,
    owner.adapters.get(normalized.binding.agent),
    owner.isClosed
  )
}

export async function resolveExternalNativeQueue(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope
): Promise<void> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const key = nativeChatQueueScopeKey(normalized)
  const before = owner.store.getScopeState(key)
  const state = await reviewExternalNativeQueue(owner, normalized)
  if (state !== 'exited') {
    await owner.adapters
      .get(normalized.binding.agent)
      ?.abort(normalized.binding)
      .catch(() => undefined)
  }
  // A live owner keeps the pause. An unverifiable one (e.g. a turn from before a restart with no
  // recorded process) is released only on this explicit operator decision, after the stop attempt;
  // otherwise the chat could never leave the paused state.
  if (state === 'live') {
    throw new Error('native_chat_external_execution_unconfirmed')
  }
  if (owner.isClosed() || !isDeepStrictEqual(before, owner.store.getScopeState(key))) {
    throw new Error('native_chat_external_execution_changed')
  }
  owner.store.putScopeState(normalized, 'idle', owner.now().toISOString())
  recordNativeQueueReconciliation(
    normalized,
    undefined,
    state === 'exited' ? 'external_idle' : 'external_abandoned'
  )
  owner.emit(normalized)
  owner.requestDrain(nativeChatQueueScopeKey(normalized))
}
