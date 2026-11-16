import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { ActiveRoomDelivery } from './room-v2-native-delivery-types'
import {
  prepareStudioSessionModel,
  readStudioSessionModel
} from '../studio-staffing/studio-session-model-policy'

export function selectRoomNativeSend(
  adapter: NativeSessionAdapter,
  onUnguardedSend?: () => void
): NativeSessionAdapter['send'] {
  const send =
    adapter.turnCorrelation === 'provider'
      ? adapter.send
      : (adapter.sendWithReceipt ?? adapter.send)
  return async (binding, text, options) => {
    await prepareStudioSessionModel(binding, adapter)
    const observed = await readStudioSessionModel(binding, adapter)
    const selected = observed.model ? { ...binding, model: observed.model } : binding
    if (!adapter.supportsSendGuard) {
      onUnguardedSend?.()
    }
    return send.call(adapter, selected, text, options)
  }
}

export function closeActiveRoomDelivery(active: ActiveRoomDelivery): void {
  if (active.timer) {
    clearTimeout(active.timer)
  }
  active.remove()
  active.reply.clear()
  active.turn.close()
}

export function releaseActiveRoomDelivery(
  activeDeliveries: Map<string, ActiveRoomDelivery>,
  wakeId: string,
  onIdle: (released: ActiveRoomDelivery) => void
): void {
  const active = activeDeliveries.get(wakeId)
  if (!active) {
    return
  }
  activeDeliveries.delete(wakeId)
  closeActiveRoomDelivery(active)
  onIdle(active)
}

/** This cancels Studio's wait, never the shared provider process or its private session. */
export function waitForRoomNativeCall<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (effect: () => void) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', abandoned)
      effect()
    }
    const abandoned = () => finish(() => reject(signal.reason))
    signal.addEventListener('abort', abandoned, { once: true })
    // Both handlers remain attached: a late provider rejection is consumed, not unhandled.
    promise.then(
      (value) => (signal.aborted ? abandoned() : finish(() => resolve(value))),
      (error) => finish(() => reject(error))
    )
    if (signal.aborted) {
      abandoned()
    }
  })
}

/** Drains complete Room operations before the owner closes either durable store. */
export class RoomV2NativeCallLifetime {
  private readonly calls = new Set<AbortController>()
  private readonly operations = new Set<Promise<unknown>>()
  private closed = false

  track<T>(effect: () => Promise<T>): Promise<T> {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const operation = new Promise<T>((yes, no) => {
      resolve = yes
      reject = no
    })
    this.operations.add(operation)
    void operation.then(
      () => this.operations.delete(operation),
      () => this.operations.delete(operation)
    )
    try {
      effect().then(resolve, reject)
    } catch (error) {
      reject(error)
    }
    return operation
  }

  async run<T>(effect: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
    if (this.closed) {
      throw new Error('room_native_runtime_closed')
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('room_native_call_deadline_expired')
    }
    const controller = new AbortController()
    this.calls.add(controller)
    const timer = setTimeout(
      () => controller.abort(new Error('room_native_call_timeout')),
      timeoutMs
    )
    timer.unref?.()
    try {
      return await effect(controller.signal)
    } finally {
      clearTimeout(timer)
      this.calls.delete(controller)
    }
  }

  async close(): Promise<void> {
    this.closed = true
    for (const call of this.calls) {
      call.abort(new Error('room_native_runtime_closed'))
    }
    await Promise.allSettled(this.operations)
  }
}
