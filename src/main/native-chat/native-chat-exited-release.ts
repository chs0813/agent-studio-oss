import { isDeepStrictEqual } from 'node:util'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { recordNativeQueueReconciliation } from './native-chat-queue-durable-recovery'

const probing = new Set<string>()

/**
 * An unconfirmed session whose process is proven gone releases itself.
 *
 * A restart turns every running session `unknown`. Without this, its own chat stayed paused until
 * someone pressed "release", and every other chat whose folder overlapped it waited for the hold
 * to time out, though nothing could still be writing (2026-11-19). Only `exited` evidence from
 * the adapter releases; `live` and `unverifiable` keep the existing pause and bounded hold.
 */
export async function releaseExitedNativeScope(
  scope: NativeChatQueueScope,
  deps: {
    store: Pick<NativeChatMessageQueueStore, 'getScopeState' | 'putScopeState'>
    adapters: ReadonlyMap<string, Pick<NativeSessionAdapter, 'inspectExecutionState'>>
    now: () => Date
    isClosed: () => boolean
  }
): Promise<boolean> {
  const key = nativeChatQueueScopeKey(scope)
  const before = deps.store.getScopeState(key)
  const adapter = deps.adapters.get(scope.binding.agent)
  if (before?.state !== 'unknown' || !adapter?.inspectExecutionState || probing.has(key)) {
    return false
  }
  probing.add(key)
  try {
    const state = await adapter
      .inspectExecutionState(before.scope.binding, before.turnId)
      .catch(() => 'unverifiable' as const)
    if (
      state !== 'exited' ||
      deps.isClosed() ||
      !isDeepStrictEqual(before, deps.store.getScopeState(key))
    ) {
      return false
    }
    deps.store.putScopeState(before.scope, 'idle', deps.now().toISOString(), before.turnId)
    recordNativeQueueReconciliation(before.scope, undefined, 'external_idle', 'process_exit')
    return true
  } finally {
    probing.delete(key)
  }
}
