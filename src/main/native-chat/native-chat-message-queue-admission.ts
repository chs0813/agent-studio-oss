import {
  isQuotaInterruptedNativeChatItem,
  QUOTA_CONTINUATION_TEXT
} from '../../shared/native-chat-message-queue'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { nudgeQuotaRecovery } from '../studio-ops/quota-recovery-nudge'
import { isNativeEaselRetry } from './native-chat-easel-retry'
import {
  findNativeQueueAttempt,
  findManagedNativeQueueRequest
} from './native-chat-message-queue-attempt'
import type {
  NativeChatQueueItem,
  NativeChatEaselRetry,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import {
  nativeChatQueueScopeKey,
  isQuotaRefusedNativeChatItem
} from '../../shared/native-chat-message-queue'
import {
  normalizeNativeChatQueueScope,
  nativeChatQueueItemId,
  nativeChatQueueSubmissionText,
  isSameNativeChatQueueSubmission,
  type NativeChatQueueEnqueueInput
} from './native-chat-message-queue-identity'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

export function transitionNativeQueueItem({
  store,
  scope,
  itemId,
  from,
  to,
  cancellationSource,
  now
}: {
  store: NativeChatMessageQueueStore
  scope: NativeChatQueueScope
  itemId: string
  from: readonly NativeChatQueueItem['status'][]
  to: NativeChatQueueItem['status']
  cancellationSource?: NativeChatQueueItem['cancellationSource']
  now: () => Date
}): NativeChatQueueItem {
  const item = store.get(itemId)
  if (!item || nativeChatQueueScopeKey(item) !== nativeChatQueueScopeKey(scope)) {
    throw new Error('native_chat_queue_scope_conflict')
  }
  if (!from.includes(item.status)) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  if (
    to === 'cancelled' &&
    item.status === 'failed' &&
    store.list(nativeChatQueueScopeKey(item)).some((entry) => entry.retryOfItemId === item.id)
  ) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  const updated: NativeChatQueueItem = {
    ...item,
    status: to,
    ...(to === 'cancelled' ? { cancellationSource: cancellationSource ?? 'unknown' } : {}),
    updatedAt: now().toISOString(),
    ...(to === 'queued' && {
      turnId: undefined,
      finalMessageId: undefined,
      errorCode: undefined,
      failureKind: undefined,
      awaitingApproval: false
    }),
    ...(from.includes('unknown') && to === 'failed' ? { failureKind: 'not_sent' as const } : {})
  }
  store.put(updated)
  return updated
}

/** A failed executed turn is immutable; repeated confirmation selects its one successor. */
export function retryNativeQueueItem({
  store,
  scope,
  itemId,
  mode,
  requeue,
  enqueueAttempt
}: {
  store: NativeChatMessageQueueStore
  scope: NativeChatQueueScope
  itemId: string
  mode?: 'new_attempt'
  requeue: () => NativeChatQueueItem
  enqueueAttempt: (
    input: NativeChatQueueEnqueueInput,
    retryOfItemId: string,
    easelRetry?: NativeChatEaselRetry
  ) => NativeChatQueueItem
}): NativeChatQueueItem {
  const original = store.get(itemId)
  const scopeKey = nativeChatQueueScopeKey(normalizeNativeChatQueueScope(scope))
  if (!original || nativeChatQueueScopeKey(original) !== scopeKey) {
    throw new Error('native_chat_queue_scope_conflict')
  }
  if (original.status !== 'failed' && !isQuotaInterruptedNativeChatItem(original)) {
    throw new Error('native_chat_queue_transition_conflict')
  }
  if (original.failureKind === 'not_sent' && original.errorCode !== 'quota_exhausted') {
    return requeue()
  }
  if (
    !isQuotaRefusedNativeChatItem(original) &&
    original.failureKind !== 'execution' &&
    !original.turnId
  ) {
    throw new Error('native_chat_queue_failure_unverifiable')
  }
  if (mode !== 'new_attempt') {
    throw new Error('native_chat_queue_retry_requires_new_attempt')
  }
  const successor = store.list(scopeKey).find((item) => item.retryOfItemId === itemId)
  if (successor) {
    const attempt = findNativeQueueAttempt(original, store.list(scopeKey), successor.id)
    if (!attempt) {
      throw new Error('native_chat_queue_retry_lineage_conflict')
    }
    return attempt
  }
  return enqueueAttempt(
    {
      ...original,
      ...(isQuotaInterruptedNativeChatItem(original) ? { text: QUOTA_CONTINUATION_TEXT } : {}),
      idempotencyKey: `retry:${original.id}`,
      preserveText: true
    },
    original.id,
    original.easelRetry
  )
}

export function enqueueNativeQueueItem(
  input: NativeChatQueueEnqueueInput,
  {
    store,
    now,
    maxOpenItemsPerScope,
    maxOpenItemsTotal,
    onEnqueued
  }: {
    store: NativeChatMessageQueueStore
    now: () => Date
    maxOpenItemsPerScope: number
    maxOpenItemsTotal: number
    onEnqueued: (scope: NativeChatQueueScope) => void
  },
  retryOfItemId?: string,
  easelRetry?: NativeChatEaselRetry
): NativeChatQueueItem {
  const scope = normalizeNativeChatQueueScope(input)
  const scopeKey = nativeChatQueueScopeKey(scope)
  const idempotencyKey = input.idempotencyKey.trim()
  const text = nativeChatQueueSubmissionText(input)
  if (!idempotencyKey || (!text.trim() && !input.attachments?.length)) {
    throw new Error('native_chat_queue_invalid_submission')
  }
  if (Buffer.byteLength(text, 'utf8') > 1024 * 1024) {
    throw new Error('native_chat_queue_text_too_large')
  }
  const existing = store.findByIdempotency(scopeKey, idempotencyKey)
  if (existing) {
    if (
      !isSameNativeChatQueueSubmission(existing, input) ||
      (retryOfItemId && existing.retryOfItemId !== retryOfItemId)
    ) {
      throw new Error('native_chat_queue_idempotency_conflict')
    }
    return existing
  }
  const replaced = retryOfItemId ? store.get(retryOfItemId) : null
  const credit =
    replaced?.status === 'failed' && nativeChatQueueScopeKey(replaced) === scopeKey ? 1 : 0
  const passive =
    input.notificationOnly ||
    (input.origin?.kind === 'agent_direct' && input.origin.direction !== 'request')
  if (
    !passive &&
    (store.countOpen(scopeKey) - credit >= maxOpenItemsPerScope ||
      store.countOpen() - credit >= maxOpenItemsTotal)
  ) {
    throw new Error('native_chat_queue_capacity_exceeded')
  }
  const createdAt = now().toISOString()
  const item: NativeChatQueueItem = {
    ...scope,
    id: nativeChatQueueItemId(scopeKey, idempotencyKey),
    idempotencyKey,
    text,
    ...(input.origin ? { origin: input.origin } : {}),
    ...(input.notificationOnly ? { notificationOnly: true as const } : {}),
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    status: passive ? 'completed' : 'queued',
    ...(retryOfItemId ? { retryOfItemId } : {}),
    ...(easelRetry ? { easelRetry } : {}),
    createdAt,
    updatedAt: createdAt
  }
  store.insert(scopeKey, item)
  onEnqueued(scope)
  nudgeQuotaRecovery()
  return item
}

export function enqueueManagedNativeQueueRequest(
  input: NativeChatQueueEnqueueInput,
  store: NativeChatMessageQueueStore,
  enqueue: (input: NativeChatQueueEnqueueInput) => NativeChatQueueItem
): NativeChatQueueItem {
  const managedAgentId = input.binding.managedAgentId
  if (!managedAgentId) {
    throw new Error('native_chat_queue_invalid_managed_request')
  }
  const existing = findManagedNativeQueueRequest(store, managedAgentId, input.idempotencyKey.trim())
  if (existing) {
    if (
      existing.text !== nativeChatQueueSubmissionText(input) ||
      JSON.stringify(existing.attachments ?? []) !== JSON.stringify(input.attachments ?? [])
    ) {
      throw new Error('native_chat_queue_idempotency_conflict')
    }
    return existing
  }
  return enqueue(input)
}

export function retryEaselQueueItem(
  store: NativeChatMessageQueueStore,
  parent: NativeChatQueueItem,
  text: string,
  proof: NativeChatEaselRetry,
  enqueueAttempt: (
    input: NativeChatQueueEnqueueInput,
    parentId: string,
    proof?: NativeChatEaselRetry
  ) => NativeChatQueueItem
): NativeChatQueueItem {
  const current = store.get(parent.id)
  const scopeKey = nativeChatQueueScopeKey(parent)
  const key = `retry:${parent.id}`
  const id = nativeChatQueueItemId(scopeKey, key)
  if (
    !current ||
    JSON.stringify(current) !== JSON.stringify(parent) ||
    !isNativeEaselRetry(current, { ...current, id, text, easelRetry: proof })
  ) {
    throw new Error('native_chat_queue_retry_lineage_conflict')
  }
  const successor = store.list(scopeKey).find((item) => item.retryOfItemId === parent.id)
  if (successor) {
    if (successor.text !== text || JSON.stringify(successor.easelRetry) !== JSON.stringify(proof)) {
      throw new Error('native_chat_queue_retry_lineage_conflict')
    }
    return successor
  }
  return enqueueAttempt(
    { ...current, text, idempotencyKey: key, preserveText: true },
    current.id,
    proof
  )
}

export function transitionOwnedNativeQueueItem(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope,
  itemId: string,
  from: readonly NativeChatQueueItem['status'][],
  to: NativeChatQueueItem['status'],
  cancellationSource?: NativeChatQueueItem['cancellationSource']
): NativeChatQueueItem {
  const normalized = normalizeNativeChatQueueScope(scope)
  const updated = transitionNativeQueueItem({
    store: owner.store,
    scope: normalized,
    itemId,
    from,
    to,
    cancellationSource,
    now: owner.now
  })
  owner.emit(normalized)
  if (to === 'cancelled') {
    owner.requestDrain(nativeChatQueueScopeKey(normalized))
  }
  return updated
}
