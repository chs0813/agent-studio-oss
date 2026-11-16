import { failUnsubmittedRoomBatch } from './room-v2-delivery-batch'
import type { WakeReceipt, WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Delivery, RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import { admitRoomNativeDelivery } from './room-v2-native-delivery-admission'
import {
  ROOM_WAKE_COALESCE_MAX_MS,
  ROOM_WAKE_COALESCE_MS,
  shouldCoalesceRoomWake
} from './room-v2-wake-coalesce'
import {
  deliveryRecord,
  recordUndeliveredRoomMessage,
  wakeRequest
} from './room-v2-native-delivery-records'
export { createRoomBusyDeliveryQueue } from './room-v2-busy-delivery-owner'

export const ROOM_MEMBER_READY_WAIT_MS = 10 * 60_000
const HOUR_MS = 60 * 60_000
const WAITING_REASONS = new Set([
  'room_target_busy',
  'room_member_not_ready',
  'room_native_wake_not_executed',
  'room_agent_reply_delivery_held',
  'room_agent_request_delivery_held',
  'room_mention_delivery_held',
  // Throttled automatic work: sent once the shared wake budget has room again (canWake).
  'room_wake_budget_held',
  // R22 §4.4 pilot Rooms: automatic posts merged into one wake (room-v2-wake-coalesce.ts).
  'room_wake_coalesce'
])
/** An automatic message waits this long for the wake budget or a spent account's reset. */
const BUDGET_WAIT_MS = 6 * HOUR_MS
export type RoomWaitingReason =
  | 'room_target_busy'
  | 'room_member_not_ready'
  | 'room_wake_budget_held'
  | 'room_wake_coalesce'

type Waiting = { event: RoomV2Event; request: WakeRequest; delivery: RoomV2Delivery; since: number }

/** Durable held records are the queue. The original AutomationService supplies its only clock. */
export class RoomBusyDeliveryQueue {
  private readonly waiting = new Map<string, Waiting>()
  private active: Promise<void> | null = null
  private rerun = false
  private closed = false
  private readonly unsubscribe?: () => void

  constructor(
    private readonly deps: {
      repository: RoomV2Repository
      kernel: Pick<
        CollaborationKernelRepository,
        'listReconciliationWakes' | 'getWakeReceipt' | 'getWakeRequest'
      >
      now: () => Date
      ready: (roomId: string, agentId: string) => boolean
      busy: (request: WakeRequest, now: Date) => Promise<boolean>
      retry: (
        event: RoomV2Event,
        previousAttemptId: string,
        targetAgentId: string
      ) => Promise<unknown>
      retryBatch: (members: readonly RoomV2Delivery[]) => Promise<unknown>
      /** Peeks the shared wake budget for an Agent; absent means no throttling. */
      canWake?: (agentId: string) => boolean
      subscribeTick?: (listener: () => void, interval: () => number) => () => void
    }
  ) {
    this.unsubscribe = deps.subscribeTick?.(
      () => this.restore(),
      () => 15_000
    )
  }

  hold(event: RoomV2Event, request: WakeRequest, reason: RoomWaitingReason): void {
    this.deps.repository.eventScopes.resolve(event)
    const at = this.deps.now().toISOString()
    this.deps.repository.putDelivery({
      ...deliveryRecord(event, request, 'held', at, reason),
      executionState: 'not_started'
    })
  }

  restore(): void {
    if (this.closed) {
      return
    }
    if (this.active) {
      this.rerun = true
      return
    }
    const now = this.deps.now()
    this.deps.repository.expireHeldDeliveries(
      now,
      (wakeId) => !!this.deps.kernel.getWakeReceipt(wakeId)
    )
    this.waiting.clear()
    for (const delivery of this.deps.repository.listHeldDeliveries()) {
      if (
        !WAITING_REASONS.has(delivery.reason ?? '') &&
        !(delivery.status === 'pending' && delivery.batchMemberIds)
      ) {
        continue
      }
      const stored = this.deps.repository.getEventById(delivery.roomId, delivery.eventId)
      if (!stored) {
        continue
      }
      const event = { ...stored, subjectAgentId: delivery.agentId }
      const request =
        this.deps.kernel.getWakeRequest(delivery.wakeId ?? '') ??
        wakeRequest(
          event,
          delivery.previousAttemptId
            ? {
                previousAttemptId: delivery.previousAttemptId,
                createdAt: delivery.attemptCreatedAt!
              }
            : undefined
        )
      // An already-issued batch is reconciled through its original wake, never sent again here.
      if (delivery.status === 'pending' && this.deps.kernel.getWakeReceipt(request.wakeId)) {
        continue
      }
      this.waiting.set(delivery.id, {
        event,
        request,
        delivery,
        since: Date.parse(event.createdAt)
      })
    }
    this.active = this.drain()
      .catch(() => console.error('[room-v2] held recovery failed'))
      .finally(() => {
        this.active = null
        if (this.rerun && !this.closed) {
          this.rerun = false
          this.onIdle()
        }
      })
  }

  onIdle(): void {
    queueMicrotask(() => this.restore())
  }

  close(): Promise<void> {
    this.closed = true
    this.unsubscribe?.()
    this.waiting.clear()
    return this.active ?? Promise.resolve()
  }

  private async drain(): Promise<void> {
    if (this.closed) {
      return
    }
    const groups = new Map<string, Waiting[]>()
    for (const waiting of this.waiting.values()) {
      let scope: string | null
      try {
        scope = this.deps.repository.eventScopes.resolve(waiting.event)
      } catch (error) {
        if (error instanceof Error && error.message === 'room_item_sessions_disabled') {
          continue
        }
        throw error
      }
      const key = JSON.stringify([
        waiting.event.roomId,
        waiting.request.targetAgentId,
        scope,
        // The user's own messages never wait behind automatic throttling or merge windows.
        waiting.request.initiator === 'operator',
        waiting.delivery.batchMemberIds ? waiting.delivery.id : null
      ])
      const group = groups.get(key) ?? []
      group.push(waiting)
      groups.set(key, group)
    }
    // The user's own messages are sent first, so an automatic batch never takes the member first.
    const ordered = [...groups.values()].sort(
      (a, b) =>
        Number(b[0]?.request.initiator === 'operator') -
        Number(a[0]?.request.initiator === 'operator')
    )
    for (const group of ordered) {
      const last = group.at(-1)!
      const now = this.deps.now()
      const busy = await this.deps.busy(last.request, now)
      const ready = this.deps.ready(last.event.roomId, last.request.targetAgentId)
      const throttled =
        group.some((waiting) => waiting.delivery.reason === 'room_wake_budget_held') &&
        this.deps.canWake?.(last.request.targetAgentId) === false
      // A merge window still open: wait for the posts that may join this member's batch.
      // A steady stream cannot hold the batch past 60 seconds from its oldest post.
      const merged = group.filter((waiting) => waiting.delivery.reason === 'room_wake_coalesce')
      const held = merged.map((waiting) => now.getTime() - Date.parse(waiting.delivery.updatedAt))
      const merging =
        held.some((age) => age < ROOM_WAKE_COALESCE_MS) &&
        !held.some((age) => age >= ROOM_WAKE_COALESCE_MAX_MS)
      if (this.closed) {
        return
      }
      for (const waiting of group) {
        const limit =
          waiting.delivery.reason === 'room_member_not_ready'
            ? ROOM_MEMBER_READY_WAIT_MS
            : waiting.delivery.reason === 'room_target_busy'
              ? 2 * HOUR_MS
              : waiting.delivery.reason === 'room_wake_budget_held'
                ? BUDGET_WAIT_MS
                : HOUR_MS
        if ((busy || !ready || throttled) && now.getTime() - waiting.since >= limit) {
          recordUndeliveredRoomMessage(
            this.deps.repository,
            waiting.event,
            waiting.request,
            waiting.delivery.reason === 'room_member_not_ready'
              ? 'room_native_owner_unavailable'
              : waiting.delivery.reason === 'room_target_busy'
                ? 'room_target_busy_timeout'
                : waiting.delivery.reason === 'room_wake_budget_held'
                  ? 'room_wake_budget_timeout'
                  : 'room_held_delivery_timeout',
            now.toISOString()
          )
          this.waiting.delete(waiting.delivery.id)
        }
      }
      if (busy || !ready || throttled || merging) {
        continue
      }
      const current = group.filter((waiting) => this.waiting.has(waiting.delivery.id))
      if (!current.length) {
        continue
      }
      for (const waiting of current) {
        this.waiting.delete(waiting.delivery.id)
      }
      try {
        await (last.delivery.status === 'pending' && last.delivery.previousAttemptId
          ? this.deps.retry(last.event, last.delivery.previousAttemptId, last.request.targetAgentId)
          : this.deps.retryBatch(current.map((waiting) => waiting.delivery)))
      } catch (error) {
        if (!this.closed) {
          failUnsubmittedRoomBatch(
            this.deps.repository,
            this.deps.kernel,
            current.map((waiting) => waiting.delivery),
            error,
            this.deps.now().toISOString()
          )
        }
        console.error('[room-v2] held delivery retry failed', {
          code: 'room_held_delivery_retry_failed'
        })
      }
    }
  }
}
/**
 * Runs the admission checks; a member whose conversation is not set up yet holds the message in
 * the queue. Returns the requested receipt when held, null when delivery should go on. Stays
 * synchronous when admission is, so delivery still reaches the provider call in the same tick.
 */
export function admitOrHoldRoomDelivery(
  queue: RoomBusyDeliveryQueue,
  admission: Omit<Parameters<typeof admitRoomNativeDelivery>[0], 'onNotReady'>
): WakeReceipt | null | Promise<WakeReceipt | null> {
  let held = false
  const { event, request, now } = admission
  // First attempt only (a retry carries its own attempt id): pilot Rooms merge automatic posts.
  if (
    request.wakeId === wakeRequest(event).wakeId &&
    shouldCoalesceRoomWake(admission.deps.repository, event, request)
  ) {
    queue.hold(event, request, 'room_wake_coalesce')
    return {
      schemaVersion: 1,
      wakeId: request.wakeId,
      targetAgentId: request.targetAgentId,
      state: 'requested',
      attempt: 0,
      reason: 'room_wake_coalesce',
      updatedAt: now().toISOString()
    }
  }
  const result = (): WakeReceipt | null =>
    held
      ? {
          schemaVersion: 1,
          wakeId: request.wakeId,
          targetAgentId: request.targetAgentId,
          state: 'requested',
          attempt: 0,
          reason: 'room_member_not_ready',
          updatedAt: now().toISOString()
        }
      : null
  const onError = (error: unknown): WakeReceipt | null => {
    if (!held) {
      throw error
    }
    return result()
  }
  try {
    const admitted = admitRoomNativeDelivery({
      ...admission,
      onNotReady: () => {
        held = true
        queue.hold(event, request, 'room_member_not_ready')
      }
    })
    return admitted ? admitted.then(result, onError) : null
  } catch (error) {
    return onError(error)
  }
}
