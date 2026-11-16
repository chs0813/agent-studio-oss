import type { RoomV2AttentionItem, RoomV2Delivery } from '../../shared/room-v2-types'
import type { NativeChatQueueSnapshot } from '../../shared/native-chat-message-queue'
import type { StudioRuntimeEventInput } from '../../shared/studio-runtime-events'
import type { StudioRuntimeEventStore } from './studio-runtime-event-store'

export function runtimeReason(reason?: string): string | null {
  return reason && /^[a-z0-9_:-]{1,100}$/.test(reason) ? reason : null
}

export function recordRuntimeDelivery(events: StudioRuntimeEventStore, item: RoomV2Delivery): void {
  const base = {
    objectId: item.id,
    agentId: item.agentId,
    roomId: item.roomId,
    sessionId: item.nativeSessionRef ?? null,
    at: item.updatedAt,
    reason: runtimeReason(item.reason)
  }
  events.append({
    ...base,
    kind: 'delivery',
    state: item.status,
    level:
      item.status === 'failed'
        ? 'error'
        : ['held', 'unknown'].includes(item.status)
          ? 'warn'
          : 'info'
  })
  recordQuotaTransition(events, base, item.reason === 'quota_exhausted')
  if (
    item.previousAttemptId &&
    item.status === 'pending' &&
    events.latest('quota', item.previousAttemptId)?.state === 'paused'
  ) {
    events.append({
      ...base,
      kind: 'quota',
      state: 'continued',
      level: 'info',
      objectId: item.previousAttemptId,
      reason: 'new_attempt'
    })
  }
}

export function recordRuntimeAttention(
  events: StudioRuntimeEventStore,
  item: RoomV2AttentionItem
): void {
  const base = {
    objectId: item.id,
    roomId: item.roomId,
    at: item.updatedAt,
    state: item.status,
    level: item.status === 'open' ? ('warn' as const) : ('info' as const),
    reason: item.category
  }
  events.append({ ...base, kind: 'attention' })
  if (item.category === 'approval_required') {
    events.append({ ...base, kind: 'approval' })
  }
}

export function recordRuntimeQueue(
  events: StudioRuntimeEventStore,
  snapshot: NativeChatQueueSnapshot
): void {
  for (const item of snapshot.items) {
    const base = {
      objectId: item.id,
      agentId: item.binding.managedAgentId ?? null,
      sessionId: item.binding.sessionId,
      at: item.updatedAt,
      reason: runtimeReason(item.errorCode)
    }
    events.append({
      ...base,
      kind: 'queue',
      state: item.status,
      reason: item.status === 'cancelled' ? (item.cancellationSource ?? 'unknown') : base.reason,
      level: item.status === 'failed' ? 'error' : item.status === 'unknown' ? 'warn' : 'info'
    })
    recordQuotaTransition(events, base, item.errorCode === 'quota_exhausted')
    if (item.retryOfItemId && events.latest('quota', item.retryOfItemId)?.state === 'paused') {
      events.append({
        ...base,
        kind: 'quota',
        state: 'continued',
        level: 'info',
        objectId: item.retryOfItemId,
        reason: 'new_attempt'
      })
    }
  }
}

function recordQuotaTransition(
  events: StudioRuntimeEventStore,
  base: Pick<
    StudioRuntimeEventInput,
    'objectId' | 'agentId' | 'roomId' | 'sessionId' | 'at' | 'reason'
  >,
  paused: boolean
): void {
  try {
    if (paused && events.latest('quota', base.objectId)?.state !== 'continued') {
      events.append({ ...base, kind: 'quota', state: 'paused', level: 'warn' })
    } else if (events.latest('quota', base.objectId)?.state === 'paused') {
      events.append({ ...base, kind: 'quota', state: 'recovered', level: 'info' })
    }
  } catch {
    console.error('[studio] quota event unavailable')
  }
}
