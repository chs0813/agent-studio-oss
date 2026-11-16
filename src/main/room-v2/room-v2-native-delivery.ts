import * as batch from './room-v2-delivery-batch'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { RoomNativeDeliveryEvents } from './room-v2-native-delivery-events'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import { sameNativeQuotaIdentity } from '../native-session/native-quota-identity'
import { holdRoomQuota } from './room-v2-quota-hold'
import {
  quotaRetryRequest,
  quotaContinuationText,
  roomHistoryRetryNotice
} from './room-v2-delivery-attempt'
import { deliveryRecord } from './room-v2-native-delivery-records'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import { resolveRoomNativeToolCaller } from './room-v2-native-tool-caller'
import type { OpenRoomConversation } from './room-v2-native-conversations'
import type {
  ActiveRoomDelivery as ActiveDelivery,
  RoomNativeDeliveryDependencies as Dependencies
} from './room-v2-native-delivery-types'
import { RoomV2NativeTurn } from './room-v2-native-turn'
import { roomNativeCallFailure } from './room-v2-native-diagnostics'
import {
  RoomV2NativeCallLifetime,
  releaseActiveRoomDelivery,
  selectRoomNativeSend,
  waitForRoomNativeCall
} from './room-v2-native-call-lifetime'
import { RoomV2NativeReplyBuffer } from './room-v2-native-reply-buffer'
import {
  roomNativeRecordWriters,
  ROOM_NATIVE_OPEN_TIMEOUT_MS,
  wakeRequest,
  requireStoredAddressedEvent
} from './room-v2-native-delivery-records'
import { roomNativeSendOptions } from './room-v2-native-send-options'
import { settleRoomDeliveryReceipt } from './room-v2-native-delivery-receipt'
import {
  admitOrHoldRoomDelivery,
  createRoomBusyDeliveryQueue,
  type RoomBusyDeliveryQueue
} from './room-v2-busy-delivery-queue'

/** Explicit operator or authorized Agent actions share one native-delivery owner. */
export class RoomV2NativeDelivery {
  private readonly now: () => Date
  private readonly records: ReturnType<typeof roomNativeRecordWriters>
  private readonly active = new Map<string, ActiveDelivery>()
  private readonly calls = new RoomV2NativeCallLifetime()
  private readonly events: RoomNativeDeliveryEvents
  private readonly busy: RoomBusyDeliveryQueue
  private closed = false

  constructor(private readonly deps: Dependencies) {
    if (typeof deps.settleExitedBusyWake !== 'function') {
      throw new Error('room_busy_settlement_unavailable')
    }
    this.now = deps.now ?? (() => new Date())
    this.records = roomNativeRecordWriters(deps.kernel, deps.repository, this.now)
    this.events = new RoomNativeDeliveryEvents(
      deps,
      this.active,
      this.records,
      this.now,
      (wakeId) => this.release(wakeId)
    )
    this.busy = createRoomBusyDeliveryQueue(
      deps,
      this.now,
      this.retryQuotaHeld,
      this.retryHeldBatch,
      this.calls,
      (wakeId) => this.release(wakeId)
    )
    this.busy.onIdle()
  }

  deliver(input: unknown, authorizeEffect?: () => void, targetAgentId?: string) {
    return this.calls.track(() => this.deliverWithinLifetime(input, authorizeEffect, targetAgentId))
  }

  resolveToolCaller = (roomId: string, agentId: string, request: NativeSessionToolRequest) =>
    resolveRoomNativeToolCaller(this.active, this.deps, roomId, agentId, request)

  permissionContextFor = (roomId: string, agentId: string) =>
    this.events.permissionContextFor(roomId, agentId)

  retryQuotaHeld = (
    input: unknown,
    previousAttemptId: string,
    targetAgentId: string,
    expectedIdentity?: NativeQuotaIdentity
  ): Promise<WakeReceipt> =>
    this.calls.track(() =>
      this.deliverWithinLifetime(
        input,
        undefined,
        targetAgentId,
        previousAttemptId,
        expectedIdentity
      )
    )

  retryHeldBatch = (members: readonly RoomV2Delivery[]) =>
    batch.retryRoomHeldBatch(this.deps, members, this.now().toISOString(), this.retryQuotaHeld)

  /** Messages held for a busy member before a restart wait again for it to be idle. */
  restoreBusyHeld = (): void => this.busy.restore()

  hasActiveDelivery = (roomId: string, agentId: string): boolean =>
    this.events.hasActiveDelivery(roomId, agentId)

  private async deliverWithinLifetime(
    input: unknown,
    authorizeEffect?: () => void,
    targetAgentId?: string,
    previousAttemptId?: string,
    expectedIdentity?: NativeQuotaIdentity
  ): Promise<WakeReceipt> {
    if (this.closed) {
      throw new Error('room_native_delivery_closed')
    }
    const event = requireStoredAddressedEvent(
      this.deps.repository,
      input,
      this.deps.authorizeAgentEvent,
      targetAgentId
    )
    const request = previousAttemptId
      ? quotaRetryRequest(
          event,
          this.deps.repository.listDeliveries(event.id),
          previousAttemptId,
          this.now().toISOString()
        )
      : wakeRequest(event)
    const replay = this.deps.kernel.getWakeReceipt(request.wakeId)
    if (replay) {
      return replay
    }
    if (previousAttemptId) {
      this.deps.repository.putDelivery({
        ...deliveryRecord(event, request, 'pending', this.now().toISOString()),
        previousAttemptId,
        attemptCreatedAt: request.createdAt
      })
    }
    const admitted = admitOrHoldRoomDelivery(this.busy, {
      deps: this.deps,
      calls: this.calls,
      closed: () => this.closed,
      now: this.now,
      event,
      request
    })
    const held = admitted instanceof Promise ? await admitted : admitted
    if (held) {
      return held
    }
    const conversations = this.deps.conversations.forEvent(event)
    const receipt = await this.deps.coordinator.execute(request, async () => {
      let opened: OpenRoomConversation
      try {
        opened = await this.calls.run(
          (signal) => conversations.open(event.roomId, event.subjectAgentId!, signal),
          Math.min(
            ROOM_NATIVE_OPEN_TIMEOUT_MS,
            Date.parse(request.expiresAt) - this.now().getTime()
          )
        )
      } catch (error) {
        return this.records.openFailed(event, request, error)
      }
      if (this.closed) {
        this.records.undelivered(event, request, 'room_native_delivery_closed')
        throw new Error('room_native_delivery_closed')
      }
      const continuation = quotaContinuationText(
        this.deps.repository.listDeliveries(event.id),
        previousAttemptId,
        opened.binding.sessionId
      )
      let quotaIdentity: NativeQuotaIdentity | undefined
      let quotaPaused = false
      let identityChanged = false
      const beforeSend = (identity?: NativeQuotaIdentity) => {
        if (this.closed) {
          throw new Error('room_native_delivery_closed')
        }
        conversations.assertCurrent(event.roomId, event.subjectAgentId!, opened)
        this.deps.repository.briefs.deliveryPrefix(event.roomId, request.targetAgentId, event.id)
        batch.authorizeRoomDeliveryBatch(this.deps, event, request)
        authorizeEffect?.()
        quotaIdentity = identity ?? quotaIdentity
        const hold = identity && this.deps.getQuotaHold?.(identity)
        if (hold) {
          holdRoomQuota(this.deps.repository, event, request, hold, this.now().toISOString())
          this.records.record(request, 'held', undefined, 'quota_exhausted')
          quotaPaused = true
          throw new Error('quota_exhausted')
        }
      }
      const beforePreparedSend = (identity?: NativeQuotaIdentity) => {
        if (expectedIdentity && !sameNativeQuotaIdentity(identity ?? null, expectedIdentity)) {
          identityChanged = true
          this.records.undelivered(event, request, 'room_quota_identity_changed')
          this.records.record(request, 'failed', undefined, 'room_quota_identity_changed')
          throw new Error('room_quota_identity_changed')
        }
        beforeSend(identity)
      }
      beforePreparedSend((await opened.adapter.getQuotaIdentity?.(opened.binding)) ?? undefined)
      const executionRef = {
        transport: 'native_session' as const,
        runtimeId: opened.runtimeSessionId,
        sessionId: opened.binding.sessionId
      }
      this.records.record(request, 'starting', executionRef)
      let crossedSendGate = false
      const active: ActiveDelivery = {
        readQuotaIdentity: () => quotaIdentity,
        permissions: this.deps.capturePermissions?.(event.roomId, request.targetAgentId),
        event,
        request,
        opened,
        reply: new RoomV2NativeReplyBuffer(),
        remove: () => {},
        turn: new RoomV2NativeTurn(
          (frame) => this.events.onEvent(active, frame),
          opened.adapter.exactSessionTurn === true
        )
      }
      this.active.set(request.wakeId, active)
      try {
        this.events.observe(active)
        this.records.writeDelivery(event, request, 'wake_requested')
        // Awaiting a terminal receipt here deadlocks dynamic tools before turn-ID acknowledgement.
        const sent = await this.calls.run(
          (signal) =>
            waitForRoomNativeCall(
              selectRoomNativeSend(opened.adapter, () => {
                crossedSendGate = true
              }).call(
                opened.adapter,
                opened.binding,
                roomHistoryRetryNotice(
                  this.deps.repository.listDeliveries(event.id),
                  previousAttemptId
                ) +
                  (continuation ??
                    batch.roomNativeDeliveryText(this.deps, event, request, opened.binding)),
                ...roomNativeSendOptions(
                  opened.adapter,
                  event,
                  request,
                  (identity) => {
                    beforePreparedSend(identity)
                    crossedSendGate = true
                  },
                  beforeSend
                )
              ),
              signal
            ),
          Date.parse(request.expiresAt) - this.now().getTime()
        )
        if (!sent?.turnId) {
          throw new Error('room_native_turn_unconfirmed')
        }
        active.turn.acknowledge(sent.turnId)
        return { ...executionRef, turnId: sent.turnId }
      } catch (cause) {
        if (identityChanged) {
          this.release(request.wakeId)
          throw new Error('room_quota_identity_changed')
        }
        if (quotaPaused) {
          this.release(request.wakeId)
          throw new Error('quota_exhausted')
        }
        if (this.active.has(request.wakeId)) {
          if (crossedSendGate) {
            this.events.holdAndRelease(active, 'room_native_send_unconfirmed')
          } else {
            this.events.failUnsent(active, cause)
          }
        }
        throw roomNativeCallFailure('send', request, cause, 'room_native_send_unconfirmed')
      }
    })
    settleRoomDeliveryReceipt({
      repository: this.deps.repository,
      records: this.records,
      busy: this.busy,
      now: this.now,
      event,
      request,
      receipt,
      previousAttemptId
    })
    return receipt
  }

  async close(): Promise<void> {
    this.closed = true
    const inspection = this.busy.close()
    this.events.holdAll('room_native_runtime_closed')
    await Promise.all([this.calls.close(), inspection])
  }

  private release = (wakeId: string): void =>
    releaseActiveRoomDelivery(this.active, wakeId, (released) => {
      this.busy.onIdle()
      this.deps.onConversationIdle?.(released.opened.binding)
    })
}
