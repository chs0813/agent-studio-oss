import { describe, expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import {
  NativeSessionAdapterRegistry,
  subscribeNativeSessionEvents
} from './native-session-adapter-registry'

function fixture() {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const close = vi.fn(async () => {})
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: async (binding) => ({ runtimeSessionId: binding.sessionId, messages: [] }),
    send: async () => {},
    abort: async () => {},
    close,
    onEvent: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  const emit = (event: NativeSessionEvent) => {
    for (const listener of listeners) {
      listener(event)
    }
  }
  return { adapter, close, emit, listeners }
}
const event: NativeSessionEvent = {
  binding: { agent: 'grok', sessionId: 'native-registry-canary' },
  lifecycle: { state: 'working', turnId: 'native-turn', timestamp: null }
}

describe('native adapter registry event ownership', () => {
  it('checks the current admission policy while retaining events and native owner access', async () => {
    const native = fixture()
    let enabled = false
    const registry = new NativeSessionAdapterRegistry([['grok', native.adapter]], () => enabled)
    const received = vi.fn()
    registry.onEvent(received)
    const adapter = registry.get('grok')
    if (!adapter) {
      throw new Error('Missing native fixture adapter')
    }
    try {
      await expect(adapter.send(event.binding, 'blocked')).rejects.toThrow(
        'native_session_adapter_disabled:grok'
      )
      native.emit(event)
      expect(received).toHaveBeenCalledExactlyOnceWith(event)
      await expect(adapter.resume(event.binding)).resolves.toMatchObject({
        runtimeSessionId: event.binding.sessionId
      })
      enabled = true
      await expect(adapter.send(event.binding, 'enabled')).resolves.toBeUndefined()
      expect([...registry.values()]).toEqual([adapter])
      expect([...registry.entries()]).toEqual([['grok', adapter]])
    } finally {
      await registry.close()
    }
    expect(native.close).toHaveBeenCalledOnce()
  })
  it('blocks late registrations while shutdown waits for the original owners', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const native = fixture()
    let release!: () => void
    native.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    registry.register('grok', native.adapter)
    const shutdown = registry.close()
    expect(registry.close()).toBe(shutdown)
    expect(() => registry.register('new-system', fixture().adapter)).toThrow(
      'native_adapter_registry_stopping'
    )
    await Promise.resolve()
    await Promise.resolve()
    release()
    await shutdown
    expect(native.close).toHaveBeenCalledOnce()
    expect(registry.size).toBe(0)
  })
  it('does not repeat a listener added again while handling the same frame', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const native = fixture()
    registry.register('grok', native.adapter)
    let count = 0
    let remove = () => {}
    const listener = () => {
      count++
      remove()
      remove = registry.onEvent(listener)
    }
    remove = registry.onEvent(listener)
    native.emit(event)
    expect(count).toBe(1)
    remove()
    await registry.close()
  })
  it('keeps subscriptions live for drivers added after startup', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const received = vi.fn()
    const stop = subscribeNativeSessionEvents(registry, received)
    const native = fixture()
    registry.register('grok', native.adapter)
    native.emit(event)
    expect(received).toHaveBeenCalledExactlyOnceWith(event)
    expect(registry.get('grok')).toBe(native.adapter)
    expect([...registry.keys()]).toEqual(['grok'])
    expect([...registry]).toEqual([['grok', native.adapter]])
    expect(registry.size).toBe(1)
    const keys: string[] = []
    registry.forEach((driver, key, source) => {
      expect(source).toBe(registry)
      expect(driver).toBe(native.adapter)
      keys.push(key)
    })
    expect(keys).toEqual(['grok'])
    stop()
    native.emit(event)
    expect(received).toHaveBeenCalledTimes(1)
    await registry.close()
    expect(native.close).toHaveBeenCalledOnce()
    expect(native.listeners.size).toBe(0)
  })
  it('never publishes duplicate events or closes a driver still referenced by another registration', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const native = fixture()
    registry.register('grok', native.adapter)
    registry.register('grok-alias', native.adapter)
    expect(() => registry.register('grok', fixture().adapter)).toThrow(
      'native_adapter_already_registered'
    )
    const received = vi.fn()
    registry.onEvent(received)
    native.emit(event)
    expect(received).toHaveBeenCalledOnce()
    await registry.unregister('grok-alias')
    expect(native.close).not.toHaveBeenCalled()
    await registry.close()
    expect(native.close).toHaveBeenCalledOnce()
  })
  it('retains the original driver and events until its close actually settles', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const native = fixture()
    let release!: () => void
    native.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    registry.register('grok', native.adapter)
    const received = vi.fn()
    registry.onEvent(received)
    const closing = registry.unregister('grok')
    expect(registry.unregister('grok')).toBe(closing)
    await Promise.resolve()
    expect(native.close).toHaveBeenCalledOnce()
    expect(registry.get('grok')).toBe(native.adapter)
    expect(() => registry.register('other', native.adapter)).toThrow('native_adapter_closing')
    native.emit(event)
    expect(received).toHaveBeenCalledOnce()
    release()
    await closing
    expect(registry.has('grok')).toBe(false)
    expect(native.listeners.size).toBe(0)
  })
  it('does not claim removal when the native close failed', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const native = fixture()
    native.close.mockRejectedValueOnce(new Error('owner_close_unconfirmed'))
    registry.register('grok', native.adapter)
    await expect(registry.unregister('grok')).rejects.toThrow('owner_close_unconfirmed')
    expect(registry.get('grok')).toBe(native.adapter)
    await registry.close()
    expect(registry.size).toBe(0)
  })
  it('keeps failed owners observable while finishing shutdown of other drivers', async () => {
    const registry = new NativeSessionAdapterRegistry()
    const failed = fixture()
    const closed = fixture()
    failed.close.mockRejectedValueOnce(new Error('owner_close_unconfirmed'))
    registry.register('grok', failed.adapter)
    registry.register('other-system', closed.adapter)
    const received = vi.fn()
    registry.onEvent(received)
    await expect(registry.close()).rejects.toThrow('owner_close_unconfirmed')
    expect(registry.get('grok')).toBe(failed.adapter)
    expect(registry.has('other-system')).toBe(false)
    expect(closed.close).toHaveBeenCalledOnce()
    failed.emit(event)
    expect(received).toHaveBeenCalledExactlyOnceWith(event)
    await registry.close()
    expect(registry.size).toBe(0)
    expect(failed.close).toHaveBeenCalledTimes(2)
  })
  it('retains compatibility for private static provider maps and removes their listeners', () => {
    const native = fixture()
    const received = vi.fn()
    const stop = subscribeNativeSessionEvents(new Map([['grok', native.adapter]]), received)
    native.emit(event)
    expect(received).toHaveBeenCalledExactlyOnceWith(event)
    stop()
    native.emit(event)
    expect(received).toHaveBeenCalledOnce()
    expect(native.listeners.size).toBe(0)
  })
})
