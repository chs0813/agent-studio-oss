import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import type {
  NativeQuotaIdentity,
  NativeSessionAdapter
} from '../../shared/native-session-adapter-types'
import type { NativeQuotaRecoveryPreview } from '../../shared/native-chat-message-queue'
import { nativeChatQuotaRecoverableItems } from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'

const RESET_GRACE_MS = 60 * 60_000
/** Longer than any subscription window, so a hold with no known reset cannot outlive its limit. */
const UNDATED_HOLD_MAX_MS = 8 * 24 * 60 * 60_000

/**
 * Drops holds nothing is waiting under once their limit has certainly lifted. Only queued
 * messages are probed and cleared by recovery, so an orphaned hold would otherwise stay until
 * someone sends on that account again. If the limit is somehow still on, the next send re-holds.
 */
export function pruneStaleNativeQuotaHolds(store: NativeChatMessageQueueStore, now: Date): void {
  for (const hold of store.listQuotaHolds()) {
    const expiresAt = hold.resetAt
      ? Date.parse(hold.resetAt) + RESET_GRACE_MS
      : Date.parse(hold.observedAt) + UNDATED_HOLD_MAX_MS
    if (
      expiresAt < now.getTime() &&
      !previewNativeQuotaRecovery(store, hold.identity).items.length
    ) {
      store.clearQuotaHold(hold.identity)
    }
  }
}

export function nativeQuotaRecoveryCandidates(
  store: NativeChatMessageQueueStore,
  adapters?: ReadonlyMap<string, NativeSessionAdapter>
) {
  pruneStaleNativeQuotaHolds(store, new Date())
  const holds = store.listQuotaHolds()
  return store.listQuotaRecoveryScopeKeys().flatMap((key) => {
    const first = nativeChatQuotaRecoverableItems(store.list(key))[0]
    const hold = holds.find((item) =>
      sameNativeQuotaIdentity(item.identity, first?.quotaIdentity ?? null)
    )
    return first && hold
      ? [
          {
            binding: first.binding,
            identity: hold.identity,
            ...(adapters
              ? {
                  currentIdentity: async () =>
                    (await adapters.get(first.binding.agent)?.getQuotaIdentity?.(first.binding)) ??
                    null
                }
              : {}),
            ...(hold.resetAt ? { resetAt: hold.resetAt } : {})
          }
        ]
      : []
  })
}

export function previewNativeQuotaRecovery(
  store: NativeChatMessageQueueStore,
  identity: NativeQuotaIdentity
): NativeQuotaRecoveryPreview {
  return {
    items: store.listQuotaRecoveryScopeKeys().flatMap((key) => {
      const queued = nativeChatQuotaRecoverableItems(store.list(key))
      if (!sameNativeQuotaIdentity(queued[0]?.quotaIdentity ?? null, identity)) {
        return []
      }
      return queued.map((item) => ({
        id: item.id,
        sessionId: item.binding.sessionId,
        ...(item.binding.managedAgentId ? { managedAgentId: item.binding.managedAgentId } : {}),
        text: item.text.slice(0, 240)
      }))
    })
  }
}

export function findNativeQuotaHold(
  store: NativeChatMessageQueueStore,
  identity: NativeQuotaIdentity
) {
  return (
    store.listQuotaHolds().find((hold) => sameNativeQuotaIdentity(hold.identity, identity)) ?? null
  )
}

export async function previewNativeQueueQuota(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope
): Promise<NativeQuotaRecoveryPreview> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const identity = await owner.adapters
    .get(normalized.binding.agent)
    ?.getQuotaIdentity?.(normalized.binding)
  if (!identity) {
    return { items: [] }
  }
  return previewNativeQuotaRecovery(
    owner.store,
    heldQuotaIdentityForSession(owner.store, normalized.binding.sessionId, identity)
  )
}

/**
 * The account a chat's held messages wait under: the signed-in one, or after a subscription
 * switch the previous account that still holds this chat's messages.
 */
export function heldQuotaIdentityForSession(
  store: Pick<NativeChatMessageQueueStore, 'listQuotaHolds'> &
    Parameters<typeof previewNativeQuotaRecovery>[0],
  sessionId: string,
  current: NativeQuotaIdentity
): NativeQuotaIdentity {
  if (previewNativeQuotaRecovery(store, current).items.length) {
    return current
  }
  for (const hold of store.listQuotaHolds()) {
    if (
      hold.identity.provider === current.provider &&
      previewNativeQuotaRecovery(store, hold.identity).items.some(
        (item) => item.sessionId === sessionId
      )
    ) {
      return hold.identity
    }
  }
  return current
}
