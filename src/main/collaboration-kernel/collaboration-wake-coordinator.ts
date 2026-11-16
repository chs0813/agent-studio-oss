import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import {
  WakeRequestSchema,
  type WakeReceipt,
  type WakeRequest
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { isTerminalWake as isTerminal, wakeFailureReason } from './collaboration-wake-outcome'

type WakeExecutionRef = NonNullable<WakeReceipt['executionRef']>

type WakeCoordinatorOptions = {
  now?: () => Date
}

export class CollaborationWakeCoordinator {
  private readonly now: () => Date
  private readonly earlyNativeEvents = new Map<string, NativeSessionEvent[]>()
  private readonly nativeReceiptListeners = new Set<
    (event: NativeSessionEvent, wakeId: string) => void
  >()

  onNativeReceipt(listener: (event: NativeSessionEvent, wakeId: string) => void): () => void {
    this.nativeReceiptListeners.add(listener)
    return () => this.nativeReceiptListeners.delete(listener)
  }

  constructor(
    private readonly repository: CollaborationKernelRepository,
    options: WakeCoordinatorOptions = {}
  ) {
    this.now = options.now ?? (() => new Date())
  }

  async execute(
    input: unknown,
    effect: () => Promise<WakeExecutionRef>,
    startingExecutionRef?: WakeExecutionRef
  ): Promise<WakeReceipt> {
    const request = WakeRequestSchema.parse(input)
    const claimed = this.repository.requestWake(request)
    if (claimed.replayed || claimed.coalesced) {
      return claimed.receipt
    }
    if (claimed.receipt.state === 'rejected') {
      return claimed.receipt
    }
    const now = this.timestamp()
    if (Date.parse(now) >= Date.parse(request.expiresAt)) {
      return this.record(request, 'expired', 0, undefined, 'wake_expired')
    }
    if (request.notBefore && Date.parse(now) < Date.parse(request.notBefore)) {
      return claimed.receipt
    }
    this.record(request, 'accepted', 0)
    this.record(request, 'starting', 1, startingExecutionRef)
    try {
      const executionRef = await effect()
      const current = this.repository.getWakeReceipt(request.wakeId)
      // A synchronous provider event may already have supplied a turn id or
      // an uncertain outcome. Returning from send must not erase that evidence.
      if (current && isTerminal(current.state)) {
        this.earlyNativeEvents.delete(request.wakeId)
        return current
      }
      const buffered = this.earlyNativeEvents.get(request.wakeId) ?? []
      if (current?.state === 'unknown' && buffered.length === 0) {
        this.earlyNativeEvents.delete(request.wakeId)
        return current
      }
      if (current?.state === 'unknown' && buffered.length === 1) {
        const event = buffered[0]
        if (event?.lifecycle && event.lifecycle.state !== 'working') {
          this.earlyNativeEvents.delete(request.wakeId)
          return this.record(
            request,
            event.lifecycle.state === 'completed'
              ? 'completed'
              : event.error
                ? 'failed'
                : 'cancelled',
            1,
            { ...executionRef, turnId: event.lifecycle.turnId },
            event.error
          )
        }
      }
      const running = this.record(request, 'running', 1, executionRef)
      return this.reconcileEarlyNativeEvents(request.wakeId, executionRef) ?? running
    } catch (error) {
      this.earlyNativeEvents.delete(request.wakeId)
      const current = this.repository.getWakeReceipt(request.wakeId)
      if (current && (isTerminal(current.state) || current.state === 'unknown')) {
        return current
      }
      return this.record(request, 'failed', 1, undefined, wakeFailureReason(error))
    }
  }

  executeNative(
    input: unknown,
    binding: NativeSessionBinding,
    adapter: NativeSessionAdapter,
    text: string,
    runtimeId: string,
    sendOptions?: Parameters<NativeSessionAdapter['send']>[2]
  ): Promise<WakeReceipt> {
    const request = WakeRequestSchema.parse(input)
    if (binding.managedAgentId && binding.managedAgentId !== request.targetAgentId) {
      throw new Error('collaboration_wake_identity_conflict')
    }
    if (!adapter.capabilities.send) {
      throw new Error('collaboration_wake_adapter_unsupported')
    }
    const executionRef: WakeExecutionRef = {
      transport: 'native_session',
      runtimeId,
      sessionId: binding.sessionId
    }
    return this.execute(
      request,
      async () => {
        const sent = await adapter.send(binding, text, sendOptions)
        if (!sent?.turnId) {
          const buffered = this.earlyNativeEvents.get(request.wakeId) ?? []
          const bufferedTurnId = buffered.length === 1 ? buffered[0]?.lifecycle?.turnId : undefined
          if (bufferedTurnId) {
            return { ...executionRef, turnId: bufferedTurnId }
          }
          this.record(request, 'unknown', 1, executionRef, 'native_session_turn_receipt_missing')
          return executionRef
        }
        return { ...executionRef, turnId: sent.turnId }
      },
      executionRef
    )
  }

  bufferedWakeId(event: NativeSessionEvent): string | null {
    for (const [wakeId, events] of this.earlyNativeEvents) {
      if (
        events.some(
          (candidate) =>
            candidate.lifecycle?.turnId === event.lifecycle?.turnId &&
            candidate.binding.sessionId === event.binding.sessionId &&
            (!event.binding.managedAgentId ||
              candidate.binding.managedAgentId === event.binding.managedAgentId)
        )
      ) {
        return wakeId
      }
    }
    return null
  }

  applyNativeSessionEvent(event: NativeSessionEvent): WakeReceipt | null {
    if (!event.lifecycle) {
      return null
    }
    const match = this.repository.listReconciliationWakes().find((request) => {
      if (request.completionOwner === 'room_v2') {
        return false
      }
      const receipt = this.repository.getWakeReceipt(request.wakeId)
      if (
        !receipt?.executionRef ||
        receipt.executionRef.transport !== 'native_session' ||
        receipt.executionRef.sessionId !== event.binding.sessionId
      ) {
        return false
      }
      if (event.binding.managedAgentId && request.targetAgentId !== event.binding.managedAgentId) {
        return false
      }
      return receipt.executionRef.turnId === event.lifecycle?.turnId
    })
    if (!match) {
      this.bufferEarlyNativeEvent(event)
      return null
    }
    const current = this.repository.getWakeReceipt(match.wakeId)
    if (!current) {
      return null
    }
    const executionRef = {
      ...current.executionRef!,
      turnId: event.lifecycle.turnId
    }
    const receipt =
      event.lifecycle.state === 'working'
        ? this.record(match, 'running', Math.max(1, current.attempt), executionRef)
        : this.record(
            match,
            event.lifecycle.state === 'completed'
              ? 'completed'
              : event.error
                ? 'failed'
                : 'cancelled',
            Math.max(1, current.attempt),
            executionRef,
            event.error
          )
    for (const listener of this.nativeReceiptListeners) {
      listener(event, match.wakeId)
    }
    return receipt
  }

  private bufferEarlyNativeEvent(event: NativeSessionEvent): void {
    if (!event.lifecycle?.turnId) {
      return
    }
    const pending = this.repository.listReconciliationWakes().find((request) => {
      if (request.completionOwner === 'room_v2') {
        return false
      }
      const receipt = this.repository.getWakeReceipt(request.wakeId)
      return (
        receipt?.state === 'starting' &&
        receipt.executionRef?.transport === 'native_session' &&
        receipt.executionRef.sessionId === event.binding.sessionId &&
        !receipt.executionRef.turnId &&
        (!event.binding.managedAgentId || request.targetAgentId === event.binding.managedAgentId)
      )
    })
    if (!pending) {
      return
    }
    const buffered = this.earlyNativeEvents.get(pending.wakeId) ?? []
    if (buffered.length >= 16) {
      buffered.shift()
    }
    buffered.push(event)
    this.earlyNativeEvents.set(pending.wakeId, buffered)
  }

  private reconcileEarlyNativeEvents(
    wakeId: string,
    executionRef: WakeExecutionRef
  ): WakeReceipt | null {
    const buffered = this.earlyNativeEvents.get(wakeId) ?? []
    this.earlyNativeEvents.delete(wakeId)
    const turnId = executionRef.turnId
    if (!turnId) {
      return null
    }
    let receipt: WakeReceipt | null = null
    for (const event of buffered) {
      if (event.lifecycle?.turnId === turnId) {
        receipt = this.applyNativeSessionEvent(event) ?? receipt
      }
    }
    return receipt
  }

  reconcile(): WakeReceipt[] {
    const now = this.timestamp()
    const reconciled: WakeReceipt[] = []
    for (const request of this.repository.listReconciliationWakes()) {
      // Room must fence its binding before expiry can release the writer.
      if (request.completionOwner === 'room_v2') {
        continue
      }
      if (Date.parse(now) >= Date.parse(request.expiresAt)) {
        const current = this.repository.getWakeReceipt(request.wakeId)
        reconciled.push(
          this.record(
            request,
            'expired',
            current?.attempt ?? 0,
            current?.executionRef,
            'wake_expired'
          )
        )
      }
    }
    return reconciled
  }

  cancel(wakeId: string, reason = 'wake_cancelled'): WakeReceipt {
    const request = this.repository.listWakeRequests().find((entry) => entry.wakeId === wakeId)
    if (!request) {
      throw new Error('collaboration_wake_not_found')
    }
    if (request.completionOwner === 'room_v2') {
      throw new Error('collaboration_wake_domain_owner_required')
    }
    const current = this.repository.getWakeReceipt(wakeId)
    return this.record(request, 'cancelled', current?.attempt ?? 0, current?.executionRef, reason)
  }

  private record(
    request: WakeRequest,
    state: WakeReceipt['state'],
    attempt: number,
    executionRef?: WakeExecutionRef,
    reason?: string
  ): WakeReceipt {
    return this.repository.recordWakeReceipt({
      schemaVersion: 1,
      wakeId: request.wakeId,
      targetAgentId: request.targetAgentId,
      state,
      attempt,
      ...(executionRef ? { executionRef } : {}),
      ...(reason?.trim() ? { reason: reason.trim().slice(0, 500) } : {}),
      updatedAt: this.timestamp()
    })
  }

  private timestamp(): string {
    return this.now().toISOString()
  }
}
