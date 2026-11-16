import { isPathInsideOrEqual } from '../../shared/cross-platform-path'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import { resolve } from 'node:path'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope,
  NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'
import {
  nativeChatQueueScopeKey,
  type NativeChatMessageQueueStore
} from './native-chat-message-queue-store'
import { nativeChatQuotaRecoverableItems } from '../../shared/native-chat-message-queue'

export type NativeChatFolderHolder = NonNullable<NativeChatQueueSnapshot['folderHolder']>

/** How long an unconfirmed turn keeps other chats out of its folder (matches unknownMinutes). */
export const UNVERIFIED_FOLDER_HOLD_MS = 30 * 60_000

/** When an unconfirmed holder stops blocking other chats, or null for a working holder. */
export function nativeChatFolderHoldExpiry(holder: NativeChatFolderHolder): number | null {
  const since = Date.parse(holder.since ?? '')
  return holder.state === 'unknown' && Number.isFinite(since)
    ? since + UNVERIFIED_FOLDER_HOLD_MS
    : null
}

function folderOf(scope: Pick<NativeChatQueueScope, 'binding'>): string | null {
  const cwd = scope.binding.cwd?.trim()
  return cwd ? resolve(cwd) : null
}

function foldersOverlap(left: string, right: string): boolean {
  return isPathInsideOrEqual(left, right) || isPathInsideOrEqual(right, left)
}

export function nativeChatFolderHolders(
  store: Pick<NativeChatMessageQueueStore, 'listStarted' | 'listScopeStates'>
) {
  return [
    // An unverifiable session may still be writing; it holds the folder for a bounded time.
    ...store
      .listScopeStates()
      .filter((entry) => entry.state !== 'idle')
      .map((entry) => ({
        scope: entry.scope,
        since: entry.updatedAt,
        state: entry.state === 'unknown' ? ('unknown' as const) : ('working' as const)
      })),
    ...store.listStarted().map((item) => ({
      scope: item,
      since: item.updatedAt,
      state: 'working' as const
    }))
  ]
}

/**
 * Replies wait for the same Agent across sessions; other chats serialize overlapping folders.
 */
export function findNativeChatFolderHolder(
  store: Pick<NativeChatMessageQueueStore, 'listStarted' | 'listScopeStates'>,
  scope: NativeChatQueueScope & Pick<NativeChatQueueItem, 'origin'>,
  now = Date.now()
): NativeChatFolderHolder | null {
  const folder = folderOf(scope)
  const managedAgentId =
    scope.origin?.kind === 'agent_direct' && scope.origin.direction === 'reply'
      ? scope.binding.managedAgentId
      : undefined
  if (!folder && !managedAgentId) {
    return null
  }
  const own = nativeChatQueueScopeKey(scope)
  const holders = nativeChatFolderHolders(store)
  const holder = holders.find((entry) => {
    const other = folderOf(entry.scope)
    const sameAgent = !!managedAgentId && entry.scope.binding.managedAgentId === managedAgentId
    // An unknown turn keeps its own Agent fenced; unrelated Agents retain the bounded folder wait.
    const expired =
      !sameAgent &&
      entry.state === 'unknown' &&
      now - Date.parse(entry.since) >= UNVERIFIED_FOLDER_HOLD_MS
    return (
      !expired &&
      nativeChatQueueScopeKey(entry.scope) !== own &&
      (sameAgent || (folder !== null && other !== null && foldersOverlap(folder, other)))
    )
  })
  if (!holder) {
    return null
  }
  return {
    agent: holder.scope.binding.agent,
    state: holder.state,
    sessionId: holder.scope.binding.sessionId,
    ...(holder.scope.binding.cwd ? { cwd: holder.scope.binding.cwd } : {}),
    since: holder.since,
    ...(holder.scope.binding.managedAgentId
      ? { managedAgentId: holder.scope.binding.managedAgentId }
      : {})
  }
}

/** Why a scope's queued messages cannot go out right now, for its snapshot. */
export function nativeChatQueueBlock(
  store: Pick<
    NativeChatMessageQueueStore,
    'getScopeState' | 'listStarted' | 'listScopeStates' | 'listQuotaHolds'
  >,
  scope: NativeChatQueueScope,
  items: readonly NativeChatQueueItem[]
): Pick<
  NativeChatQueueSnapshot,
  'blockedReason' | 'folderHolder' | 'blockedSince' | 'quotaResetAt'
> {
  const queued = nativeChatQuotaRecoverableItems(items)[0]
  const hold =
    queued?.quotaIdentity &&
    store
      .listQuotaHolds()
      .find((entry) => sameNativeQuotaIdentity(entry.identity, queued.quotaIdentity ?? null))
  if (hold) {
    return {
      blockedReason: 'quota_exhausted',
      blockedSince: hold.observedAt,
      ...(hold.resetAt ? { quotaResetAt: hold.resetAt } : {})
    }
  }
  const external = store.getScopeState(nativeChatQueueScopeKey(scope))
  if (external?.state === 'working') {
    return { blockedReason: 'external_working', blockedSince: external.updatedAt }
  }
  if (external?.state === 'unknown') {
    return { blockedReason: 'external_unknown', blockedSince: external.updatedAt }
  }
  const next = items.find((item) => item.status === 'queued')
  const folderHolder = next ? findNativeChatFolderHolder(store, next) : null
  return folderHolder ? { blockedReason: 'folder_busy', folderHolder } : {}
}

/** Scopes holding a message back because another chat is writing in their folder. */
export class NativeChatFolderWaiters {
  private readonly waiting = new Set<string>()

  /** An unconfirmed holder expires on its own; retry then, since no event will announce it. */
  add(scopeKey: string, retryAt?: { at: number; requestDrain: (scopeKey: string) => void }): void {
    this.waiting.add(scopeKey)
    if (retryAt) {
      setTimeout(
        () => retryAt.requestDrain(scopeKey),
        Math.max(0, retryAt.at - Date.now()) + 1_000
      ).unref()
    }
  }

  /** Something changed that may have freed a folder: let every waiter try again. */
  wake(requestDrain: (scopeKey: string) => void): void {
    const waiting = Array.from(this.waiting)
    this.waiting.clear()
    for (const scopeKey of waiting) {
      requestDrain(scopeKey)
    }
  }
}

export function nativeChatQueueSnapshot(
  store: NativeChatMessageQueueStore,
  scope: NativeChatQueueScope
) {
  const normalized = normalizeNativeChatQueueScope(scope)
  const items = store.list(nativeChatQueueScopeKey(normalized))
  return { ...normalized, items, ...nativeChatQueueBlock(store, normalized, items) }
}

/** Read-only archive gate over the same holders and queue reservations used by dispatch. */
export function hasNativeChatFolderActivity(
  store: Pick<NativeChatMessageQueueStore, 'listStarted' | 'listScopeStates' | 'listOpenItems'>,
  folderPath: string
): boolean {
  const holds = nativeChatFolderHolders(store).map((entry) => entry.scope)
  const waiting = store.listOpenItems().filter((item) => item.status === 'queued')
  return [...holds, ...waiting].some((scope) =>
    Boolean(scope.binding.cwd && foldersOverlap(resolve(folderPath), resolve(scope.binding.cwd)))
  )
}
