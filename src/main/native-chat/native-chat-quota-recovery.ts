import type {
  NativeSessionAdapter,
  NativeQuotaIdentity
} from '../../shared/native-session-adapter-types'
import type {
  NativeChatQueueScope,
  NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'
import {
  heldQuotaIdentityForSession,
  previewNativeQuotaRecovery
} from './native-chat-quota-preview'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'

/** Queue-owner entry: recovers one scope, then publishes it while the queue is still open. */
export async function recoverOwnedNativeChatQuota(
  owner: NativeChatQueueOwner,
  scope: NativeChatQueueScope,
  options: Pick<
    Parameters<typeof recoverNativeChatQuota>[1],
    'probe' | 'retryRefused' | 'expectedItemIds' | 'expectedIdentity' | 'canRecover'
  >
): Promise<boolean> {
  const normalized = normalizeNativeChatQueueScope(scope)
  const recovered = await recoverNativeChatQuota(normalized, {
    store: owner.store,
    now: owner.now,
    adapter: owner.adapters.get(normalized.binding.agent),
    isClosed: owner.isClosed,
    requestDrain: owner.requestDrain,
    ...options
  })
  if (!owner.isClosed()) {
    owner.emit(normalized)
  }
  return recovered
}

export async function recoverNativeChatQuota(
  scope: NativeChatQueueScope,
  deps: {
    store: NativeChatMessageQueueStore
    adapter?: NativeSessionAdapter
    probe?: (identity: NativeQuotaIdentity) => Promise<boolean>
    now?: () => Date
    isClosed: () => boolean
    requestDrain: (scopeKey: string) => void
    retryRefused: (item: NativeChatQueueItem) => void
    expectedItemIds?: readonly string[]
    expectedIdentity?: NativeQuotaIdentity
    canRecover?: () => boolean
  }
): Promise<boolean> {
  if (!deps.adapter?.getQuotaIdentity || deps.isClosed() || deps.canRecover?.() === false) {
    return false
  }
  const identity = await deps.adapter.getQuotaIdentity(scope.binding)
  if (!identity) {
    return false
  }
  // Why: after a subscription switch (automatic or by hand) the held messages continue on the
  // account now signed in; requiring the original account kept them held forever.
  const held =
    deps.expectedIdentity ??
    heldQuotaIdentityForSession(deps.store, scope.binding.sessionId, identity)
  const holds = () =>
    deps.store.listQuotaHolds().filter((hold) => sameNativeQuotaIdentity(hold.identity, held))
  const original = holds()
  const expired =
    original.length > 0 &&
    original.every(
      (hold) => hold.resetAt && Date.parse(hold.resetAt) <= (deps.now?.() ?? new Date()).getTime()
    )
  const switched = !sameNativeQuotaIdentity(identity, held)
  if (
    (!switched && !expired && (!deps.probe || !(await deps.probe(identity)))) ||
    deps.isClosed()
  ) {
    return false
  }
  const current = await deps.adapter.getQuotaIdentity(scope.binding)
  if (
    deps.isClosed() ||
    !sameNativeQuotaIdentity(current, identity) ||
    JSON.stringify(holds()) !== JSON.stringify(original)
  ) {
    return false
  }
  if (
    deps.expectedItemIds &&
    JSON.stringify([...deps.expectedItemIds].sort()) !==
      JSON.stringify(
        previewNativeQuotaRecovery(deps.store, held)
          .items.map((item) => item.id)
          .sort()
      )
  ) {
    return false
  }
  if (deps.canRecover?.() === false) {
    return false
  }
  for (const item of previewNativeQuotaRecovery(deps.store, held).items) {
    const source = deps.store.get(item.id)
    if (source && ['failed', 'unknown'].includes(source.status)) {
      deps.retryRefused(source)
    }
  }
  deps.store.clearQuotaHold(held)
  for (const key of deps.store.listQueuedScopeKeys()) {
    if (deps.store.list(key)[0]?.binding.agent === identity.provider) {
      deps.requestDrain(key)
    }
  }
  return true
}
