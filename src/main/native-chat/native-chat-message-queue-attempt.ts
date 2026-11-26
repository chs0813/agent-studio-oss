import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { isDeepStrictEqual } from 'node:util'
import { AcpRequestError } from '../native-session/acp-json-rpc-connection'
import { NativeSessionTurnFailedError } from '../native-session/native-session-turn-interruption'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueItemId } from './native-chat-message-queue-identity'
import { isNativeEaselRetry } from './native-chat-easel-retry'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import {
  NativeSessionRequestOriginSchema,
  type NativeSessionRequestOrigin
} from '../../shared/native-session-request-origin'

/** Resolve only stored parent links; incomplete or cross-owner history cannot prove an origin. */
export function nativeQueueRequestOrigin(
  item: NativeChatQueueItem,
  store: Pick<NativeChatMessageQueueStore, 'get'>
): NativeSessionRequestOrigin | undefined {
  const seen = new Set<string>()
  const scopeKey = nativeChatQueueScopeKey(item)
  let original = item
  while (original.retryOfItemId) {
    if (seen.has(original.id)) {
      return undefined
    }
    seen.add(original.id)
    const parent = store.get(original.retryOfItemId)
    if (
      !parent ||
      nativeChatQueueScopeKey(parent) !== scopeKey ||
      !isDeepStrictEqual(parent.binding, item.binding) ||
      !isDeepStrictEqual(parent.origin, item.origin)
    ) {
      return undefined
    }
    original = parent
  }
  const parsed = NativeSessionRequestOriginSchema.safeParse({
    owner: 'native_chat_queue',
    requestId: original.id,
    attemptId: item.id
  })
  return parsed.success ? parsed.data : undefined
}

export type NativeChatQueueAttempt = { original: NativeChatQueueItem; item: NativeChatQueueItem }

/** Follow only the queue owner's deterministic, unchanged submission lineage. */
export function findNativeQueueAttempt(
  original: NativeChatQueueItem,
  items: NativeChatQueueItem[],
  itemId?: string
): NativeChatQueueItem | null {
  const byParent = new Map<string, NativeChatQueueItem[]>()
  for (const entry of items) {
    if (!entry.retryOfItemId) {
      continue
    }
    const siblings = byParent.get(entry.retryOfItemId) ?? []
    siblings.push(entry)
    byParent.set(entry.retryOfItemId, siblings)
  }
  const seen = new Set<string>()
  let item = original
  while (!seen.has(item.id)) {
    if (itemId === item.id) {
      return item
    }
    seen.add(item.id)
    const successors = byParent.get(item.id) ?? []
    if (successors.length === 0) {
      return itemId ? null : item
    }
    const next = successors[0]
    const key = `retry:${item.id}`
    if (
      !next ||
      successors.length !== 1 ||
      (!isNativeEaselRetry(item, next) &&
        (item.status !== 'failed' ||
          item.failureKind === 'not_sent' ||
          (item.failureKind !== 'execution' && !item.turnId) ||
          next.text !== item.text ||
          !isDeepStrictEqual(next.easelRetry, item.easelRetry))) ||
      next.idempotencyKey !== key ||
      next.id !== nativeChatQueueItemId(nativeChatQueueScopeKey(item), key) ||
      next.hostKey !== item.hostKey ||
      !isDeepStrictEqual(next.binding, item.binding) ||
      !isDeepStrictEqual(next.origin, item.origin) ||
      !isDeepStrictEqual(next.attachments ?? [], item.attachments ?? [])
    ) {
      throw new Error('native_chat_queue_retry_lineage_conflict')
    }
    item = next
  }
  throw new Error('native_chat_queue_retry_lineage_conflict')
}

export function findManagedNativeQueueRequest(
  store: NativeChatMessageQueueStore,
  managedAgentId: string,
  idempotencyKey: string
): NativeChatQueueItem | null {
  if (!managedAgentId.trim() || !idempotencyKey.trim()) {
    throw new Error('native_chat_queue_invalid_managed_request')
  }
  const items = store.findAcrossScopesByIdempotency(idempotencyKey)
  if (items.length > 1) {
    throw new Error('native_chat_queue_managed_request_ambiguous')
  }
  const item = items[0] ?? null
  if (item && item.binding.managedAgentId !== managedAgentId) {
    throw new Error('native_chat_queue_managed_request_owner_mismatch')
  }
  return item
}

export function findManagedNativeQueueAttempt(
  store: NativeChatMessageQueueStore,
  managedAgentId: string,
  key: string,
  itemId?: string
): NativeChatQueueAttempt | null {
  const original = findManagedNativeQueueRequest(store, managedAgentId, key)
  if (!original) {
    return null
  }
  const item = findNativeQueueAttempt(
    original,
    store.list(nativeChatQueueScopeKey(original)),
    itemId
  )
  return item ? { original, item } : null
}

/**
 * How a send that threw settles. An agent that answered the turn with an error ended it: a known
 * failure, not a send whose outcome needs review, so the queue keeps moving. A provider that
 * refused before running anything (login expired, quota) left the message unsent.
 */
export function nativeQueueSendFailure(notSent: boolean | undefined, error: unknown) {
  const answeredFailure =
    !notSent && (error instanceof AcpRequestError || error instanceof NativeSessionTurnFailedError)
  const refusedBeforeRun = error instanceof NativeSessionTurnFailedError && error.notStarted
  const status = notSent || answeredFailure ? ('failed' as const) : ('unknown' as const)
  const failureKind =
    answeredFailure && !refusedBeforeRun
      ? ('execution' as const)
      : status === 'failed'
        ? ('not_sent' as const)
        : undefined
  return { answeredFailure, status, failureKind }
}
