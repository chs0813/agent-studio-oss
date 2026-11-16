import { isDeepStrictEqual } from 'node:util'
import {
  nativeChatQueueNeedsReview,
  nativeChatQueueScopeKey
} from '../../shared/native-chat-message-queue'
import type { StudioExecutionResolution } from '../../shared/studio-execution-review'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { findManagedNativeQueueAttempt } from './native-chat-message-queue-attempt'
import { settleUnknownNativeQueueItem } from './native-chat-queue-durable-recovery'

export type NativeRecoveryDecision = {
  actor: { kind: 'agent' | 'operator' | 'system'; id: string }
  resolution?: 'superseded'
  evidenceEventId?: string
  note?: string
  assertCurrent: () => void
}
/** Only the responsible person's explicit decision can release an unprovable turn. */
export async function abandonManagedNativeRequest(
  owner: NativeChatQueueOwner,
  agentId: string,
  key: string,
  itemId: string,
  decision: NativeRecoveryDecision
) {
  decision.assertCurrent()
  const original = findManagedNativeQueueAttempt(owner.store, agentId, key, itemId)?.item
  if (!original || !nativeChatQueueNeedsReview(original)) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  const adapter = owner.adapters.get(original.binding.agent)
  if (!adapter) {
    throw new Error('native_chat_queue_provider_unavailable')
  }
  const inspect = async () =>
    (await adapter
      .inspectExecutionState?.(original.binding, original.turnId)
      .catch(() => 'unverifiable' as const)) ?? 'unverifiable'
  const before = await inspect()
  decision.assertCurrent()
  if (decision.resolution !== 'superseded' && before !== 'exited') {
    await adapter.abort(original.binding).catch(() => undefined)
  }
  const after = before === 'exited' ? before : await inspect()
  decision.assertCurrent()
  if (owner.isClosed() || !isDeepStrictEqual(owner.store.get(itemId), original)) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  const released = after === 'exited' || (before === 'unverifiable' && after === 'unverifiable')
  const at = owner.now().toISOString()
  const recoveryResolution: StudioExecutionResolution = {
    decision: decision.resolution ?? 'abandon',
    actor: decision.actor,
    decidedAt: at,
    executionState: after,
    released,
    ...(decision.evidenceEventId ? { evidenceEventId: decision.evidenceEventId } : {}),
    ...(decision.note ? { note: decision.note } : {})
  }
  const item = {
    ...original,
    recoveryResolution,
    updatedAt: at,
    ...(released
      ? { status: 'interrupted' as const, errorCode: 'native_recovery_explicitly_abandoned' }
      : {})
  }
  owner.store.put(item)
  if (released) {
    settleUnknownNativeQueueItem(owner.store, item, 'interrupted', at)
  }
  owner.emit(item)
  if (released) {
    owner.requestDrain(nativeChatQueueScopeKey(item))
  }
  return item
}
