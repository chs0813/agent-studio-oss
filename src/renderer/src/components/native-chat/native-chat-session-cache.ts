import type {
  NativeChatMessage,
  NativeChatTurnLifecycle,
  AgentType
} from '../../../../shared/native-chat-types'
import {
  mergeNativeChatMessages,
  boundNativeChatWindow
} from '../../../../shared/native-chat-merge'

export type NativeChatSessionCacheIdentity = {
  agent: AgentType
  sessionId: string
  runtimeEnvironmentId?: string | null
}

export type NativeChatSessionCacheEntry = {
  messages: NativeChatMessage[]
  hasMore: boolean
  limit: number
  lifecycle?: NativeChatTurnLifecycle
  updatedAt: number
}

const MAX_ENTRIES = 32
const MAX_MESSAGES_PER_ENTRY = 2_000

const cache = new Map<string, NativeChatSessionCacheEntry>()

export function nativeChatSessionCacheKey(identity: NativeChatSessionCacheIdentity): string {
  return `${identity.runtimeEnvironmentId ?? 'local'}\u0000${identity.agent}\u0000${identity.sessionId}`
}

function touch(key: string, entry: NativeChatSessionCacheEntry): NativeChatSessionCacheEntry {
  cache.delete(key)
  cache.set(key, entry)
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) {
      break
    }
    cache.delete(oldest)
  }
  return entry
}

export function getNativeChatSessionCache(
  identity: NativeChatSessionCacheIdentity
): NativeChatSessionCacheEntry | null {
  const key = nativeChatSessionCacheKey(identity)
  const entry = cache.get(key)
  if (!entry) {
    return null
  }
  touch(key, entry)
  return entry
}

/** Store a read/snapshot result. Smaller windows never discard a wider cached
 * page; they merge their newer tail into it instead. */
export function replaceNativeChatSessionCache(
  identity: NativeChatSessionCacheIdentity,
  incoming: {
    messages: NativeChatMessage[]
    hasMore: boolean
    limit: number
    lifecycle?: NativeChatTurnLifecycle
    authoritative?: boolean
  }
): NativeChatSessionCacheEntry {
  const key = nativeChatSessionCacheKey(identity)
  const existing = cache.get(key)
  const messages =
    existing && !incoming.authoritative && incoming.limit < existing.limit
      ? boundNativeChatWindow(
          mergeNativeChatMessages(existing.messages, incoming.messages),
          MAX_MESSAGES_PER_ENTRY
        )
      : boundNativeChatWindow(incoming.messages, MAX_MESSAGES_PER_ENTRY)
  return touch(key, {
    messages,
    hasMore:
      existing && !incoming.authoritative && incoming.limit < existing.limit
        ? existing.hasMore || incoming.hasMore
        : incoming.hasMore,
    limit: Math.max(existing?.limit ?? 0, incoming.limit),
    ...(incoming.lifecycle
      ? { lifecycle: incoming.lifecycle }
      : existing?.lifecycle
        ? { lifecycle: existing.lifecycle }
        : {}),
    updatedAt: Date.now()
  })
}

export function appendNativeChatSessionCache(
  identity: NativeChatSessionCacheIdentity,
  messages: NativeChatMessage[],
  lifecycle?: NativeChatTurnLifecycle
): NativeChatSessionCacheEntry {
  const key = nativeChatSessionCacheKey(identity)
  const existing = cache.get(key)
  return touch(key, {
    messages: boundNativeChatWindow(
      mergeNativeChatMessages(existing?.messages ?? [], messages),
      MAX_MESSAGES_PER_ENTRY
    ),
    hasMore: existing?.hasMore ?? false,
    limit: existing?.limit ?? messages.length,
    ...(lifecycle ? { lifecycle } : existing?.lifecycle ? { lifecycle: existing.lifecycle } : {}),
    updatedAt: Date.now()
  })
}

export function clearNativeChatSessionCache(): void {
  cache.clear()
}

export function nativeChatSessionCacheSizeForTests(): number {
  return cache.size
}
