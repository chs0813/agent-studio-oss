import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { nativeSteerStopNotice, nativeSupplementText } from './native-chat-steer-notice'
import { isActiveNativeChatQueueStatus } from '../../shared/native-chat-message-queue'

const ENDED: readonly NativeChatQueueItem['status'][] = ['interrupted', 'failed', 'cancelled']

/**
 * A reply Studio stopped to take in a supplement goes back to the head of the queue with a
 * reminder of what it had done and the supplements after its own text, so the original request
 * (and a private message's reply route) is finished by the same item.
 */
function resumeStoppedItem(
  store: NativeChatMessageQueueStore,
  scopeKey: string,
  item: NativeChatQueueItem & { steerResume: NonNullable<NativeChatQueueItem['steerResume']> },
  now: string
): void {
  const supplements = store
    .list(scopeKey)
    .filter(
      (entry) =>
        entry.status === 'queued' &&
        entry.merge?.via === 'resume' &&
        entry.merge.intoItemId === item.id &&
        item.steerResume.itemIds.includes(entry.id)
    )
  const {
    steerResume,
    turnId: _turnId,
    finalMessageId: _finalMessageId,
    awaitingApproval: _awaitingApproval,
    lastProgressAt: _lastProgressAt,
    lastProgressKey: _lastProgressKey,
    lastProgressSourceAt: _lastProgressSourceAt,
    errorCode: _errorCode,
    failureKind: _failureKind,
    cancellationSource: _cancellationSource,
    preparation: _preparation,
    ...rest
  } = item
  const prior = item.resumeContext
  store.put({
    ...rest,
    status: 'queued',
    operatorAdmitted: true,
    resumeContext: {
      itemIds: [...(prior?.itemIds ?? []), ...supplements.map((entry) => entry.id)],
      before: `${nativeSteerStopNotice(steerResume, 'auto')}\n\n【原任务】`,
      after: [prior?.after, ...supplements.map(nativeSupplementText)].filter(Boolean).join('\n\n')
    },
    updatedAt: now
  })
  store.promote(scopeKey, item.id)
}

/** Settles what auto steer left waiting; returns whether anything in the chat changed. */
export function settleNativeQueueMerges(
  store: NativeChatMessageQueueStore,
  scopeKey: string,
  now: string
): boolean {
  let changed = false
  for (const item of store.list(scopeKey)) {
    if (item.status === 'interrupted' && item.steerResume) {
      resumeStoppedItem(store, scopeKey, { ...item, steerResume: item.steerResume }, now)
      changed = true
    }
  }
  for (const item of store.list(scopeKey)) {
    if (item.status !== 'queued') {
      continue
    }
    let next: NativeChatQueueItem | null = null
    if (item.steerWaitingFor) {
      const parent = store.get(item.steerWaitingFor)
      if (!parent || !isActiveNativeChatQueueStatus(parent.status)) {
        const { steerWaitingFor: _waiting, ...rest } = item
        next = rest
      }
    }
    const merge = item.merge
    if (merge && !merge.pending) {
      const parent = store.get(merge.intoItemId)
      const { merge: _merge, ...unmerged } = next ?? item
      if (parent?.status === 'completed') {
        // A stop that lost the race to the reply's own end never sent the supplement.
        const taken = merge.via === 'inject' || !!parent.resumeContext?.itemIds.includes(item.id)
        next = taken
          ? {
              ...(next ?? item),
              status: 'completed',
              ...(parent.turnId ? { turnId: parent.turnId } : {}),
              ...(parent.finalMessageId ? { finalMessageId: parent.finalMessageId } : {})
            }
          : unmerged
      } else if (!parent || ENDED.includes(parent.status)) {
        // The turn it went into did not finish: send the supplement on its own again.
        next = unmerged
      }
    }
    if (next) {
      store.put({ ...next, updatedAt: now })
      changed = true
    }
  }
  return changed
}
