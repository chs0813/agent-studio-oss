import { ROOM_NATIVE_REPLY_WAIT_MS } from './room-v2-native-delivery-records'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type {
  ActiveRoomDelivery as ActiveDelivery,
  RoomNativeDeliveryDependencies as Dependencies
} from './room-v2-native-delivery-types'
import { type roomNativeRecordWriters, sameBinding } from './room-v2-native-delivery-records'
import { holdRoomQuota } from './room-v2-quota-hold'
import { commitBufferedNativeReply } from './room-v2-native-replies'
import { recordRoomReplyFailure } from './room-v2-native-diagnostics'

/** Consumes events against the delivery owner's same active map and record writers. */
export class RoomNativeDeliveryEvents {
  constructor(
    private readonly deps: Dependencies,
    private readonly active: ReadonlyMap<string, ActiveDelivery>,
    private readonly records: ReturnType<typeof roomNativeRecordWriters>,
    private readonly now: () => Date,
    private readonly release: (wakeId: string) => void
  ) {}
  observe(active: ActiveDelivery): void {
    active.remove = active.opened.adapter.onEvent((frame) => {
      if (!this.active.has(active.request.wakeId) || !sameBinding(active.opened, frame)) {
        return
      }
      try {
        active.turn.receive(frame)
      } catch {
        this.holdAndRelease(active, 'room_native_early_frame_limit')
      }
    })
    active.timer = setTimeout(() => {
      this.holdAndRelease(active, 'room_native_reply_timeout')
    }, ROOM_NATIVE_REPLY_WAIT_MS)
    active.timer.unref?.()
  }

  failUnsent(active: ActiveDelivery, cause: unknown): void {
    const { event, request, opened } = active
    const executionRef = {
      transport: 'native_session' as const,
      runtimeId: opened.runtimeSessionId,
      sessionId: opened.binding.sessionId
    }
    const reason =
      cause instanceof Error && /^[a-z][a-z0-9_]{1,120}$/.test(cause.message)
        ? cause.message
        : 'room_native_send_not_started'
    try {
      this.records.undelivered(event, request, reason)
      this.records.record(request, 'failed', executionRef, reason)
    } finally {
      this.release(request.wakeId)
    }
  }

  hasActiveDelivery(roomId: string, agentId: string): boolean {
    return [...this.active.values()].some(
      (delivery) => delivery.event.roomId === roomId && delivery.event.subjectAgentId === agentId
    )
  }

  permissionContextFor(roomId: string, agentId: string) {
    return [...this.active.values()].find(
      (delivery) => delivery.event.roomId === roomId && delivery.request.targetAgentId === agentId
    )?.permissions
  }

  holdAll(reason: string): void {
    for (const active of this.active.values()) {
      this.holdAndRelease(active, reason)
    }
  }

  onEvent(active: ActiveDelivery, frame: NativeSessionEvent): void {
    if (!this.active.has(active.request.wakeId) || !sameBinding(active.opened, frame)) {
      return
    }
    const lifecycle = frame.lifecycle
    if (lifecycle && active.turn.turnId !== lifecycle.turnId) {
      return
    }
    try {
      if (frame.quotaExhausted) {
        const identity = frame.quotaIdentity ?? active.readQuotaIdentity?.()
        if (
          identity?.provider === frame.binding.agent &&
          (frame.quotaExecutionNotStarted || active.turn.turnId)
        ) {
          const now = this.now().toISOString()
          holdRoomQuota(
            this.deps.repository,
            active.event,
            active.request,
            {
              identity,
              observedAt: now,
              ...(frame.quotaResetAt ? { resetAt: frame.quotaResetAt } : {})
            },
            now,
            frame.quotaExecutionNotStarted
              ? undefined
              : { sessionId: active.opened.binding.sessionId, turnId: active.turn.turnId! }
          )
          this.records.record(active.request, 'held', undefined, 'quota_exhausted')
        } else {
          // The provider may already have acted: quota recovery must verify this original turn.
          this.records.unknown(
            active.event,
            active.request,
            'quota_exhausted',
            'held',
            frame.quotaResetAt
          )
        }
        this.release(active.request.wakeId)
        return
      }
      if (frame.error || frame.terminalFailure) {
        if (!this.records.writeTerminalFailure(active, frame)) {
          this.records.unknown(active.event, active.request, 'room_native_provider_error')
        }
        this.release(active.request.wakeId)
        return
      }
      if (!lifecycle) {
        return
      }
      // Progress is also a state write. Revocation/recovery must fence late
      // working frames, not just the final reply, or unknown regresses to running.
      this.deps.conversations
        .forEvent(active.event)
        .assertCurrent(active.event.roomId, active.request.targetAgentId, active.opened)
      if (active.event.agentExchange) {
        this.deps.authorizeAgentEvent!(active.event)
      }
      active.reply.append(frame)
      const executionRef = {
        transport: 'native_session' as const,
        runtimeId: active.opened.runtimeSessionId,
        sessionId: active.opened.binding.sessionId,
        turnId: lifecycle.turnId
      }
      if (lifecycle.state === 'working') {
        this.records.record(active.request, 'running', executionRef)
        this.records.writeDelivery(active.event, active.request, 'working')
        return
      }
      if (lifecycle.state === 'interrupted') {
        this.records.record(active.request, 'cancelled', executionRef)
        this.records.writeDelivery(active.event, active.request, 'cancelled')
      } else {
        this.complete(active, executionRef)
      }
      this.release(active.request.wakeId)
    } catch (error) {
      // Never let a Room persistence error escape into the provider's event parser.
      // Leave the durable wake outstanding and expose a bounded diagnostic for reconciliation.
      recordRoomReplyFailure(active.request, error)
      console.error('[room-v2] native reply persistence failed', {
        code: 'room_native_reply_persist_failed'
      })
      this.holdAndRelease(active, 'room_native_reply_persist_failed')
    }
  }

  private complete(
    active: ActiveDelivery,
    executionRef: NonNullable<WakeReceipt['executionRef']>
  ): void {
    const reply = commitBufferedNativeReply(this.deps, active, this.now().toISOString())
    if (!reply) {
      this.records.unknown(active.event, active.request, 'room_native_reply_missing', 'held')
      return
    }
    // Only commit completion after the reply is durable, so a crash cannot report a lost reply as done.
    this.records.record(active.request, 'completed', executionRef)
    this.deps.onReplyCommitted?.(reply)
  }

  holdAndRelease(active: ActiveDelivery, reason: string): void {
    try {
      this.records.unknown(active.event, active.request, reason)
    } catch {
      console.error('[room-v2] native hold persistence failed', {
        code: 'room_native_hold_persist_failed'
      })
    } finally {
      this.release(active.request.wakeId)
    }
  }
}
