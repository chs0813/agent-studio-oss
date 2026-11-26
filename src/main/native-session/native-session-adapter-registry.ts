import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { guardNativeSessionAdapterDispatch } from './native-session-dispatch-admission'
import {
  NATIVE_SESSION_IDLE_RELEASE_MS,
  NATIVE_SESSION_IDLE_SWEEP_MS,
  NativeSessionActivity
} from './native-session-idle-release'

type NativeSessionEventListener = (event: NativeSessionEvent) => void
type NativeSessionEventSource = ReadonlyMap<string, NativeSessionAdapter> & {
  onEvent(listener: NativeSessionEventListener): () => void
}

/** Registry owns subscriptions; the execution owner must drain before unregistering a driver. */
export class NativeSessionAdapterRegistry implements ReadonlyMap<string, NativeSessionAdapter> {
  private readonly adapters = new Map<string, NativeSessionAdapter>()
  private readonly drivers = new Map<string, NativeSessionAdapter>()
  private readonly removeListeners = new Map<NativeSessionAdapter, () => void>()
  private readonly closing = new Map<NativeSessionAdapter, Promise<void>>()
  private readonly listeners = new Set<NativeSessionEventListener>()
  private shutdown: Promise<void> | null = null
  private idleSweep: ReturnType<typeof setInterval> | null = null
  private readonly activity = new WeakMap<NativeSessionAdapter, NativeSessionActivity>()

  constructor(
    entries: Iterable<readonly [string, NativeSessionAdapter]> = [],
    private readonly isDispatchEnabled?: (system: string) => boolean
  ) {
    for (const [system, adapter] of entries) {
      this.register(system, adapter)
    }
  }

  register(system: string, adapter: NativeSessionAdapter): void {
    if (this.shutdown) {
      throw new Error('native_adapter_registry_stopping')
    }
    if (!system || system.trim() !== system) {
      throw new Error('native_adapter_identity_invalid')
    }
    if (this.adapters.has(system)) {
      throw new Error('native_adapter_already_registered')
    }
    if (this.closing.has(adapter)) {
      throw new Error('native_adapter_closing')
    }
    if (!this.removeListeners.has(adapter)) {
      this.removeListeners.set(
        adapter,
        adapter.onEvent((event) => {
          this.activityOf(adapter).touch(event.binding.sessionId)
          // Snapshot prevents a listener re-added by its callback from looping on the same frame.
          const currentListeners = [...this.listeners]
          for (const listener of currentListeners) {
            if (this.listeners.has(listener)) {
              listener(event)
            }
          }
        })
      )
    }
    this.drivers.set(system, adapter)
    this.adapters.set(
      system,
      this.isDispatchEnabled
        ? guardNativeSessionAdapterDispatch(
            adapter,
            system,
            () =>
              !this.shutdown &&
              !this.closing.has(adapter) &&
              this.isDispatchEnabled?.(system) === true
          )
        : adapter
    )
  }

  unregister(system: string): Promise<void> {
    const adapter = this.drivers.get(system)
    if (!adapter) {
      return Promise.resolve()
    }
    const existing = this.closing.get(adapter)
    if (existing) {
      return existing
    }
    if ([...this.drivers].some(([key, driver]) => key !== system && driver === adapter)) {
      this.adapters.delete(system)
      this.drivers.delete(system)
      return Promise.resolve()
    }
    const closing = Promise.resolve()
      .then(() => adapter.close())
      .then(() => {
        this.removeListeners.get(adapter)?.()
        this.removeListeners.delete(adapter)
        this.adapters.delete(system)
        this.drivers.delete(system)
      })
      .finally(() => {
        this.closing.delete(adapter)
      })
    this.closing.set(adapter, closing)
    return closing
  }

  /** Asks every agent system to stop its processes idle for `idleMs`; resolves with how many stopped. */
  async releaseIdle(idleMs: number): Promise<number> {
    if (this.shutdown) {
      return 0
    }
    const drivers = [...new Set(this.drivers.values())].filter((d) => !this.closing.has(d))
    const settled = await Promise.allSettled(
      drivers.map((d) => d.releaseIdle?.((id) => this.activityOf(d).isIdle(id, idleMs)) ?? 0)
    )
    return settled.reduce((sum, r) => sum + (r.status === 'fulfilled' ? r.value : 0), 0)
  }

  /** Sweeps for idle agent processes every `everyMs` until the registry closes; safe to call twice. */
  startIdleRelease(
    idleMs = NATIVE_SESSION_IDLE_RELEASE_MS,
    everyMs = NATIVE_SESSION_IDLE_SWEEP_MS
  ): void {
    this.idleSweep ??= setInterval(() => void this.releaseIdle(idleMs), everyMs)
    this.idleSweep.unref?.()
  }

  private activityOf(adapter: NativeSessionAdapter): NativeSessionActivity {
    let activity = this.activity.get(adapter)
    if (!activity) {
      activity = new NativeSessionActivity()
      this.activity.set(adapter, activity)
    }
    return activity
  }

  close(): Promise<void> {
    clearInterval(this.idleSweep ?? undefined)
    this.idleSweep = null
    if (this.shutdown) {
      return this.shutdown
    }
    const shutdown = Promise.resolve()
      .then(async () => {
        const settled = await Promise.allSettled(
          [...this.adapters.keys()].map((system) => this.unregister(system))
        )
        const failure = settled.find((result) => result.status === 'rejected')
        if (failure?.status === 'rejected') {
          throw failure.reason
        }
        this.listeners.clear()
      })
      .finally(() => {
        this.shutdown = null
      })
    this.shutdown = shutdown
    return shutdown
  }

  onEvent(listener: NativeSessionEventListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get size(): number {
    return this.adapters.size
  }
  get(system: string) {
    return this.adapters.get(system)
  }
  has(system: string) {
    return this.adapters.has(system)
  }
  keys() {
    return this.adapters.keys()
  }
  values() {
    return this.adapters.values()
  }
  entries() {
    return this.adapters.entries()
  }
  [Symbol.iterator]() {
    return this.adapters[Symbol.iterator]()
  }
  forEach(
    callback: (
      adapter: NativeSessionAdapter,
      system: string,
      source: ReadonlyMap<string, NativeSessionAdapter>
    ) => void,
    thisArg?: unknown
  ): void {
    this.adapters.forEach((adapter, system) => {
      callback.call(thisArg, adapter, system, this)
    })
  }
}

function hasNativeSessionEvents(
  source: ReadonlyMap<string, NativeSessionAdapter>
): source is NativeSessionEventSource {
  return 'onEvent' in source && typeof source.onEvent === 'function'
}

/** Static private maps remain valid; the global registry also observes later registrations. */
export function subscribeNativeSessionEvents(
  source: ReadonlyMap<string, NativeSessionAdapter>,
  listener: NativeSessionEventListener
): () => void {
  if (hasNativeSessionEvents(source)) {
    return source.onEvent(listener)
  }
  const remove = [...new Set(source.values())].map((adapter) => adapter.onEvent(listener))
  return () => {
    for (const unsubscribe of remove) {
      unsubscribe()
    }
  }
}
