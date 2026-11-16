import {
  nativeChatQueueScopeKey,
  type NativeChatQueueItem,
  type NativeChatQueueScope,
  type NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import { nativeChatQueueBlock } from './native-chat-folder-lock'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

const activeStatuses = ['dispatching', 'submitted', 'working']
const waitingStatuses = ['queued', 'failed', 'unknown']
const visibleStatuses = new Set([
  'queued',
  'dispatching',
  'submitted',
  'working',
  'unknown',
  'failed'
])

/** Same rows as the activity window: the latest receipt plus unfinished attempts, without its retry parent. */
export function projectNativeChatQueueSnapshot(
  snapshot: NativeChatQueueSnapshot
): StudioAgentActivity | null {
  const retried = new Set(
    snapshot.items.flatMap((item) => (item.retryOfItemId ? [item.retryOfItemId] : []))
  )
  const latest = snapshot.items.at(-1)
  const items = snapshot.items.filter(
    (item) => (item === latest || visibleStatuses.has(item.status)) && !retried.has(item.id)
  )
  return projectScopeActivity(snapshot, items, snapshot)
}

function projectScopeActivity(
  scope: NativeChatQueueScope,
  items: readonly NativeChatQueueItem[],
  block: Pick<NativeChatQueueSnapshot, 'blockedReason' | 'blockedSince' | 'quotaResetAt'>,
  externalUpdatedAt?: string
): StudioAgentActivity | null {
  const agentId = scope.binding.managedAgentId
  if (!agentId) {
    return null
  }
  const active = items.find((item) => activeStatuses.includes(item.status))
  const waiting = items.find((item) => waitingStatuses.includes(item.status))
  const item = active ?? waiting ?? items.at(-1)
  const since =
    active?.createdAt ??
    block.blockedSince ??
    (waiting?.status === 'queued' ? waiting.createdAt : item?.updatedAt) ??
    externalUpdatedAt
  if (!since) {
    return null
  }
  const state: StudioAgentActivity['state'] = active
    ? active.awaitingApproval
      ? 'attention'
      : 'working'
    : block.blockedReason === 'external_working'
      ? 'working'
      : block.blockedReason === 'external_unknown'
        ? 'unverifiable'
        : block.blockedReason === 'quota_exhausted'
          ? 'attention'
          : waiting?.status === 'queued'
            ? 'queued'
            : waiting?.status === 'unknown'
              ? 'unverifiable'
              : waiting
                ? 'attention'
                : 'done'
  return {
    agentId,
    ...(item?.status === 'unknown' ? { deliveryStatus: item.status } : {}),
    ...(item?.origin ? { directMessage: item.origin } : {}),
    state,
    since,
    ...(active?.lastProgressAt ? { lastActivityAt: active.lastProgressAt } : {}),
    ...(block.quotaResetAt ? { quotaResetAt: block.quotaResetAt } : {}),
    ...(active
      ? active.awaitingApproval
        ? { reasonCode: 'approval_pending' }
        : {}
      : block.blockedReason
        ? { reasonCode: block.blockedReason }
        : item?.errorCode
          ? { reasonCode: item.errorCode }
          : {}),
    where: {
      kind: 'session',
      sessionId: scope.binding.sessionId,
      title: '',
      binding: scope.binding
    }
  }
}

/** Read the queue's existing blocking rules; this projection never drains or resumes a scope. */
export function readNativeChatQueueActivity(
  store: NativeChatMessageQueueStore,
  openOnly = false
): StudioAgentActivity[] {
  const grouped = new Map<string, NativeChatQueueItem[]>()
  const rows = openOnly ? store.listOpenItems() : store.listActivityItems()
  for (const item of rows) {
    const key = nativeChatQueueScopeKey(item)
    const items = grouped.get(key) ?? []
    items.push(item)
    grouped.set(key, items)
  }
  const scopes = new Map(
    store.listScopeStates().map((entry) => [nativeChatQueueScopeKey(entry.scope), entry.scope])
  )
  for (const [key, items] of grouped) {
    const item = items.at(-1)
    if (item) {
      scopes.set(key, item)
    }
  }
  const started = store.listStarted()
  const scopeStates = store.listScopeStates()
  const holds = store.listQuotaHolds()
  const owner = {
    getScopeState: (key: string) => store.getScopeState(key),
    listStarted: () => started,
    listScopeStates: () => scopeStates,
    listQuotaHolds: () => holds
  }
  return [...scopes].flatMap(([key, scope]): StudioAgentActivity[] => {
    const items = grouped.get(key) ?? []
    const external = store.getScopeState(key)
    const activity = projectScopeActivity(
      scope,
      items,
      nativeChatQueueBlock(owner, scope, items),
      external?.updatedAt
    )
    return activity ? [activity] : []
  })
}

/** Original durable request facts; unknown is still unfinished, never an inferred exit. */
export function hasPendingRequests(store: NativeChatMessageQueueStore, prefix: string): boolean {
  return store
    .listActivityItems()
    .some(
      (item) =>
        item.idempotencyKey.startsWith(prefix) &&
        ['queued', 'dispatching', 'submitted', 'working', 'unknown'].includes(item.status)
    )
}
