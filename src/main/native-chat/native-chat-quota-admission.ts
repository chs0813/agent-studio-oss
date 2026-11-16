import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'

/** Keep not-yet-started messages in their original durable order while this identity is paused. */
export async function holdNativeChatForQuota(
  store: NativeChatMessageQueueStore,
  item: NativeChatQueueItem,
  adapter: NativeSessionAdapter | undefined,
  onChange: (item: NativeChatQueueItem) => void
): Promise<boolean> {
  const holds = store
    .listQuotaHolds()
    .filter((hold) => hold.identity.provider === item.binding.agent)
  if (!holds.length || !adapter?.getQuotaIdentity) {
    return false
  }
  const identity = await adapter.getQuotaIdentity(item.binding)
  const current = store.get(item.id)
  if (!current || current.status !== 'queued') {
    return true
  }
  const updated = { ...current, quotaIdentity: identity ?? undefined }
  store.put(updated)
  onChange(updated)
  return store.listQuotaHolds().some((hold) => sameNativeQuotaIdentity(hold.identity, identity))
}
