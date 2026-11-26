import { readNativeQueueReceipt } from './native-chat-queue-receipt-evidence'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import {
  findManagedNativeQueueAttempt,
  findManagedNativeQueueRequest
} from './native-chat-message-queue-attempt'
import { isDeepStrictEqual } from 'node:util'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { studioDiagnosticRef } from '../observability/studio-diagnostic-fields'
import { startSpan } from '../observability/tracer'
import { recoverNativeQueueHistory } from './native-chat-queue-history-recovery'

/** Reconcile original evidence, or requeue one history-proven missing message. */
export async function recoverNativeQueueItem(input: {
  item: NativeChatQueueItem | null
  adapter?: NativeSessionAdapter
  store: NativeChatMessageQueueStore
  isClosed: () => boolean
  now: () => Date
  onRecovered: (item: NativeChatQueueItem) => void
}): Promise<NativeChatQueueItem | null> {
  const original = input.item
  if (!original || !input.adapter) {
    return original
  }
  const scopeKey = nativeChatQueueScopeKey(original)
  const external = input.store.getScopeState(scopeKey)
  const completedExternal =
    original.status === 'completed' &&
    external?.state === 'unknown' &&
    external.turnId === original.turnId
  if (
    original.status !== 'unknown' &&
    original.errorCode !== 'native_chat_cancel_pending' &&
    original.errorCode !== 'unverifiable' &&
    !completedExternal
  ) {
    return original
  }
  let fromHistory = false
  let { receipt } =
    original.errorCode === 'native_chat_cancel_pending' || original.status === 'failed'
      ? { receipt: null }
      : await readNativeQueueReceipt(original, input.adapter)
  if (input.isClosed()) {
    return null
  }
  if (!receipt && !completedExternal) {
    const recovered = await recoverNativeQueueHistory({
      ...input,
      item: original,
      adapter: input.adapter
    })
    if (!recovered || !('reply' in recovered)) {
      return input.store.get(original.id)
    }
    receipt = recovered
    fromHistory = true
  }
  if (input.isClosed()) {
    return null
  }
  const current = input.store.get(original.id)
  if (
    (!receipt?.terminalFailure && !receipt?.reply.trim()) ||
    !isDeepStrictEqual(current, original)
  ) {
    return current
  }
  if (completedExternal) {
    if (
      receipt?.terminalFailure ||
      !isDeepStrictEqual(input.store.getScopeState(scopeKey), external)
    ) {
      return current
    }
    input.store.putScopeState(original, 'idle', input.now().toISOString(), original.turnId)
    recordNativeQueueReconciliation(
      original,
      original.id,
      'external_idle',
      'provider_terminal_receipt'
    )
    input.onRecovered(original)
    return original
  }
  const updated: NativeChatQueueItem = {
    ...original,
    status: receipt?.terminalFailure ? 'failed' : 'completed',
    ...(fromHistory && !original.turnId && receipt?.messageId
      ? { turnId: `history:${receipt.messageId}` }
      : {}),
    ...(receipt?.messageId ? { finalMessageId: receipt.messageId } : {}),
    updatedAt: input.now().toISOString(),
    errorCode: receipt?.terminalFailure
      ? (receipt.errorCode ?? 'native_session_failed')
      : undefined,
    ...(receipt?.terminalFailure ? { failureKind: 'execution' as const } : {}),
    awaitingApproval: false
  }
  input.store.put(updated)
  // Consumers compare persisted proof, whose JSON omits optional undefined fields.
  const persisted = input.store.get(updated.id)
  if (!persisted) {
    return null
  }
  const scope = input.store.getScopeState(nativeChatQueueScopeKey(original))
  if (
    scope?.state === 'unknown' &&
    scope.turnId === original.turnId &&
    isDeepStrictEqual(scope, external)
  ) {
    input.store.putScopeState(original, 'idle', updated.updatedAt, original.turnId)
  }
  recordNativeQueueReconciliation(
    original,
    original.id,
    updated.status === 'failed' ? 'failed' : 'completed',
    'provider_terminal_receipt'
  )
  input.onRecovered(persisted)
  return persisted
}

export function recordNativeQueueReconciliation(
  scope: NativeChatQueueScope,
  itemId: string | undefined,
  resolution:
    | 'completed'
    | 'failed'
    | 'interrupted'
    | 'not_sent'
    | 'external_idle'
    | 'external_abandoned',
  evidence: 'user_attested' | 'provider_terminal_receipt' | 'process_exit' = 'user_attested'
): void {
  const span = startSpan('native_chat.queue_reconcile', {
    kind: 'internal',
    attributes: {
      agent: scope.binding.agent,
      session_ref: studioDiagnosticRef(scope.binding.sessionId),
      item_ref: studioDiagnosticRef(itemId),
      resolution,
      evidence
    }
  })
  span.end()
}

export function reconcileManagedNativeQueueRequest(
  owner: NativeChatQueueOwner,
  managedAgentId: string,
  key: string,
  attempt?: { itemId?: string }
) {
  const item = attempt
    ? (findManagedNativeQueueAttempt(owner.store, managedAgentId, key, attempt.itemId)?.item ??
      null)
    : findManagedNativeQueueRequest(owner.store, managedAgentId, key)
  return recoverNativeQueueItem({
    item,
    adapter: item ? owner.adapters.get(item.binding.agent) : undefined,
    store: owner.store,
    now: owner.now,
    isClosed: owner.isClosed,
    onRecovered: (recovered) => {
      owner.emit(recovered)
      owner.requestDrain(nativeChatQueueScopeKey(recovered))
    }
  })
}

export type NativeQueueReviewRequest = {
  managedAgentId: string
  idempotencyKey: string
  itemId?: string
}

export function listUnknownManagedNativeQueueRequests(
  owner: NativeChatQueueOwner
): NativeChatQueueItem[] {
  return owner.store.listActivityItems().filter(
    (item) =>
      // A stop ("cancel pending") still owned by its running send settles when that send
      // returns; only one left over after a restart (then 'unknown') needs a review.
      (item.status === 'unknown' ||
        (item.errorCode === 'unverifiable' &&
          owner.store.getScopeState(nativeChatQueueScopeKey(item))?.state === 'unknown')) &&
      !!item.binding.managedAgentId
  )
}

/** No writes, drain or provider sends; a changing original row cannot supply review evidence. */
export async function reviewManagedNativeQueueRequest(
  owner: NativeChatQueueOwner,
  input: NativeQueueReviewRequest
) {
  const original = findManagedNativeQueueAttempt(
    owner.store,
    input.managedAgentId,
    input.idempotencyKey,
    input.itemId
  )?.item
  if (!original || original.status !== 'unknown') {
    throw new Error('native_chat_queue_review_source_changed')
  }
  const adapter = owner.adapters.get(original.binding.agent)
  const supportsRead =
    !!adapter &&
    ((!!original.turnId && !!adapter.verifyDurableTurn) ||
      (['native_cli_turn_unconfirmed', 'native_cli_result_unconfirmed'].includes(
        original.errorCode ?? ''
      ) &&
        !!adapter.verifyDurableCommand))
  const { receipt, readError } = adapter
    ? await readNativeQueueReceipt(original, adapter)
    : { receipt: null, readError: undefined }
  if (owner.isClosed() || !isDeepStrictEqual(original, owner.store.get(original.id))) {
    throw new Error('native_chat_queue_review_source_changed')
  }
  const outcome = receipt?.terminalFailure
    ? ('failed' as const)
    : receipt?.reply.trim()
      ? ('verified' as const)
      : supportsRead
        ? ('unconfirmed' as const)
        : ('unsupported' as const)
  return {
    provider: original.binding.agent,
    outcome,
    replyPreview: outcome === 'verified' ? (receipt?.reply.slice(0, 240) ?? null) : null,
    ...(readError ? { readError } : {})
  }
}

/** The user's answer for an unconfirmed turn also settles the chat's unconfirmed state. */
export function releaseAttestedNativeQueueScope(
  store: NativeChatMessageQueueStore,
  item: NativeChatQueueItem,
  at: string
): void {
  const key = nativeChatQueueScopeKey(item)
  const scope = store.getScopeState(key)
  if (scope?.state !== 'unknown' || (scope.turnId && scope.turnId !== item.turnId)) {
    return
  }
  const open = store
    .list(key)
    .some((other) => ['dispatching', 'submitted', 'working', 'unknown'].includes(other.status))
  if (!open) {
    store.putScopeState(item, 'idle', at, item.turnId)
  }
}

/** Record the user's answer for an unconfirmed message and release the chat if it was the last. */
export function settleUnknownNativeQueueItem(
  store: NativeChatMessageQueueStore,
  item: NativeChatQueueItem,
  resolution: 'completed' | 'interrupted' | 'not_sent',
  at: string
): void {
  recordNativeQueueReconciliation(item, item.id, resolution)
  releaseAttestedNativeQueueScope(store, item, at)
}
