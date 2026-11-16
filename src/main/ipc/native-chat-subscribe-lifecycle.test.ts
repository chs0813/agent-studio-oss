import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentType, NativeChatTurnLifecycle } from '../../shared/native-chat-types'

const { handlers, listeners, subscribeTranscript } = vi.hoisted(() => ({
  handlers: new Map<string, (_event: unknown, args?: unknown) => unknown>(),
  listeners: new Map<string, (_event: unknown, args?: unknown) => unknown>(),
  subscribeTranscript: vi.fn()
}))

vi.mock('electron', () => ({
  app: { once: vi.fn() },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (_event: unknown, args?: unknown) => unknown) => {
      handlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, handler: (_event: unknown, args?: unknown) => unknown) => {
      listeners.set(channel, handler)
    })
  }
}))

vi.mock('../native-chat/transcript-watch', () => ({
  subscribeNativeChatTranscript: subscribeTranscript
}))

import {
  _getNativeChatPendingSubscriptionCountForTest,
  _getNativeChatSenderCleanupCountForTest,
  clearNativeChatSubscriptions,
  registerNativeChatHandlers
} from './native-chat'
import { nativeSessionAdapters, nativeSessionSubscriptions } from './native-chat-session-adapters'

type TestSubscription = {
  unsubscribe: ReturnType<typeof vi.fn>
  watching: boolean
}

type DeferredSubscription = {
  promise: Promise<TestSubscription>
  reject: (error: Error) => void
  resolve: () => void
  unsubscribe: ReturnType<typeof vi.fn>
}

type SenderHarness = {
  destroy: () => void
  registeredCleanupCount: () => number
  sender: {
    id: number
    isDestroyed: () => boolean
    once: (event: string, callback: () => void) => void
    send: ReturnType<typeof vi.fn>
  }
}

beforeEach(() => {
  clearNativeChatSubscriptions()
  handlers.clear()
  listeners.clear()
  subscribeTranscript.mockReset()
  registerNativeChatHandlers()
})

function deferredSubscription(): DeferredSubscription {
  const unsubscribe = vi.fn()
  let resolvePromise: (subscription: TestSubscription) => void = () => {}
  let rejectPromise: (error: Error) => void = () => {}
  const promise = new Promise<TestSubscription>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return {
    promise,
    reject: rejectPromise,
    resolve: () => resolvePromise({ unsubscribe, watching: true }),
    unsubscribe
  }
}

function createSender(id: number): SenderHarness {
  let destroyed = false
  const destroyedCallbacks: (() => void)[] = []
  return {
    destroy: () => {
      destroyed = true
      for (const callback of destroyedCallbacks) {
        callback()
      }
    },
    registeredCleanupCount: () => destroyedCallbacks.length,
    sender: {
      id,
      isDestroyed: () => destroyed,
      once: (event, callback) => {
        if (event === 'destroyed') {
          destroyedCallbacks.push(callback)
        }
      },
      send: vi.fn()
    }
  }
}

function subscribe(
  sender: SenderHarness['sender'],
  subscriptionId: string,
  agent: AgentType = 'claude',
  cwd?: string
): void {
  const listener = listeners.get('nativeChat:subscribe')
  if (!listener) {
    throw new Error('subscribe listener not registered')
  }
  listener({ sender }, { subscriptionId, agent, sessionId: `session-${subscriptionId}`, cwd })
}

type InitialSnapshotCallback = (
  messages: unknown[],
  hasMore: boolean,
  beforeOffset: number,
  error?: string,
  lifecycle?: NativeChatTurnLifecycle
) => void

// The onInitialSnapshot callback the handler passed into the Nth subscribeTranscript
// call; transcript-watch fires it during setup, so tests invoke it directly.
function initialSnapshot(callIndex: number): InitialSnapshotCallback {
  const call = subscribeTranscript.mock.calls[callIndex]
  if (!call) {
    throw new Error('subscribeTranscript was not called')
  }
  return (call[0] as { onInitialSnapshot: InitialSnapshotCallback }).onInitialSnapshot
}

function setupSignal(callIndex: number): AbortSignal {
  const signal = subscribeTranscript.mock.calls[callIndex]?.[1]
  if (!(signal instanceof AbortSignal)) {
    throw new Error('subscribe setup signal was not provided')
  }
  return signal
}

function unsubscribe(sender: SenderHarness['sender'], subscriptionId: string): void {
  const listener = listeners.get('nativeChat:unsubscribe')
  if (!listener) {
    throw new Error('unsubscribe listener not registered')
  }
  listener({ sender }, { subscriptionId })
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('timed out waiting for lifecycle state')
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('nativeChat subscribe lifecycle', () => {
  it('returns a bounded failure and clears the subscription when the native context rejects its binding', async () => {
    const adapter = nativeSessionAdapters.get('workbuddy')
    if (!adapter?.getContext) {
      throw new Error('WorkBuddy context adapter unavailable')
    }
    const context = vi.spyOn(adapter, 'getContext').mockImplementation(() => {
      throw new Error('workbuddy_session_binding_invalid')
    })
    const renderer = createSender(97)
    subscribe(renderer.sender, 'invalid-context', 'workbuddy')
    await waitFor(() => renderer.sender.send.mock.calls.length > 0)
    expect(nativeSessionSubscriptions.get(renderer.sender.id)?.has('invalid-context')).not.toBe(
      true
    )
    expect(renderer.sender.send).toHaveBeenCalledWith(
      'nativeChat:appended',
      expect.objectContaining({
        subscriptionId: 'invalid-context',
        frame: expect.objectContaining({ type: 'snapshot', error: expect.any(String) })
      })
    )
    context.mockRestore()
  })
  it('keeps the original WorkBuddy directory and managed identity when reading subscription context', async () => {
    const adapter = nativeSessionAdapters.get('workbuddy')
    if (!adapter?.getContext) {
      throw new Error('WorkBuddy context adapter unavailable')
    }
    const context = vi.spyOn(adapter, 'getContext').mockReturnValue({})
    const renderer = createSender(98)
    const listener = listeners.get('nativeChat:subscribe')
    if (!listener) {
      throw new Error('subscribe listener unavailable')
    }
    listener(
      { sender: renderer.sender },
      {
        subscriptionId: 'native-owner',
        agent: 'workbuddy',
        sessionId: 'original-session',
        cwd: '/original/workspace',
        managedAgentId: 'original-managed'
      }
    )
    expect(context).toHaveBeenCalledWith({
      agent: 'workbuddy',
      sessionId: 'original-session',
      cwd: '/original/workspace',
      managedAgentId: 'original-managed'
    })
    context.mockRestore()
  })
  it('requests a Claude context snapshot for the selected session directory', async () => {
    const adapter = nativeSessionAdapters.get('claude')
    if (!adapter?.requestContextSnapshot) {
      throw new Error('Claude context snapshot adapter unavailable')
    }
    const snapshot = vi.spyOn(adapter, 'requestContextSnapshot').mockResolvedValue()
    const renderer = createSender(99)
    subscribeTranscript.mockResolvedValue({ unsubscribe: vi.fn(), watching: true })

    subscribe(renderer.sender, 'context', 'claude', '/tmp/project')
    await waitFor(() => snapshot.mock.calls.length === 1)

    expect(snapshot).toHaveBeenCalledWith({
      agent: 'claude',
      sessionId: 'session-context',
      cwd: '/tmp/project'
    })
    snapshot.mockRestore()
  })

  it('closes a watcher that resolves after renderer unsubscribe', async () => {
    const pending = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(pending.promise)
    const renderer = createSender(1)

    subscribe(renderer.sender, 'unmount')
    expect(setupSignal(0).aborted).toBe(false)
    expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(1)
    unsubscribe(renderer.sender, 'unmount')
    expect(setupSignal(0).aborted).toBe(true)
    expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(0)
    unsubscribe(renderer.sender, 'unmount')
    expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(0)

    pending.resolve()
    await waitFor(() => pending.unsubscribe.mock.calls.length === 1)
    unsubscribe(renderer.sender, 'unmount')
    expect(pending.unsubscribe).toHaveBeenCalledOnce()
    renderer.destroy()
    expect(_getNativeChatSenderCleanupCountForTest()).toBe(0)
  })

  it('closes a watcher that resolves after renderer destruction', async () => {
    const pending = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(pending.promise)
    const renderer = createSender(2)

    subscribe(renderer.sender, 'destroy')
    expect(setupSignal(0).aborted).toBe(false)
    renderer.destroy()
    expect(setupSignal(0).aborted).toBe(true)
    expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(0)
    expect(_getNativeChatSenderCleanupCountForTest()).toBe(0)

    pending.resolve()
    await waitFor(() => pending.unsubscribe.mock.calls.length === 1)
  })

  it('keeps the latest same-id subscribe when setup resolves in reverse order', async () => {
    const older = deferredSubscription()
    const newer = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const renderer = createSender(3)

    subscribe(renderer.sender, 'same-id')
    const olderSignal = setupSignal(0)
    subscribe(renderer.sender, 'same-id')
    expect(olderSignal.aborted).toBe(true)
    expect(setupSignal(1).aborted).toBe(false)
    expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(1)

    newer.resolve()
    await waitFor(() => _getNativeChatPendingSubscriptionCountForTest() === 0)
    expect(newer.unsubscribe).not.toHaveBeenCalled()
    older.resolve()
    await waitFor(() => older.unsubscribe.mock.calls.length === 1)

    unsubscribe(renderer.sender, 'same-id')
    expect(newer.unsubscribe).toHaveBeenCalledOnce()
    renderer.destroy()
  })

  it('clears rejected setup without duplicating sender cleanup registration', async () => {
    const failed = deferredSubscription()
    const retry = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(failed.promise).mockReturnValueOnce(retry.promise)
    const renderer = createSender(4)

    subscribe(renderer.sender, 'retry')
    failed.reject(new Error('watch setup failed'))
    await waitFor(() => _getNativeChatPendingSubscriptionCountForTest() === 0)
    expect(_getNativeChatSenderCleanupCountForTest()).toBe(1)

    subscribe(renderer.sender, 'retry')
    expect(renderer.registeredCleanupCount()).toBe(1)
    retry.resolve()
    await waitFor(() => _getNativeChatPendingSubscriptionCountForTest() === 0)
    unsubscribe(renderer.sender, 'retry')
    expect(retry.unsubscribe).toHaveBeenCalledOnce()
    renderer.destroy()
    expect(_getNativeChatSenderCleanupCountForTest()).toBe(0)
  })

  it('isolates late setup from a replacement renderer reusing the sender id', async () => {
    const oldPending = deferredSubscription()
    const replacementPending = deferredSubscription()
    subscribeTranscript
      .mockReturnValueOnce(oldPending.promise)
      .mockReturnValueOnce(replacementPending.promise)
    const oldRenderer = createSender(41)
    const replacementRenderer = createSender(41)

    subscribe(oldRenderer.sender, 'remount')
    oldRenderer.destroy()
    subscribe(replacementRenderer.sender, 'remount')
    expect(replacementRenderer.registeredCleanupCount()).toBe(1)

    replacementPending.resolve()
    await waitFor(() => _getNativeChatPendingSubscriptionCountForTest() === 0)
    oldPending.resolve()
    await waitFor(() => oldPending.unsubscribe.mock.calls.length === 1)
    expect(replacementPending.unsubscribe).not.toHaveBeenCalled()

    replacementRenderer.destroy()
    expect(replacementPending.unsubscribe).toHaveBeenCalledOnce()
    expect(_getNativeChatSenderCleanupCountForTest()).toBe(0)
  })

  it('forwards an initial-drain error onto the snapshot frame', () => {
    const pending = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(pending.promise)
    const renderer = createSender(5)

    subscribe(renderer.sender, 'drain-error')
    // transcript-watch delivers the drain error synchronously via onInitialSnapshot;
    // invoke the captured callback to exercise the handler's forwarding closure.
    initialSnapshot(0)([], false, 0, 'Transcript unavailable')

    expect(renderer.sender.send).toHaveBeenCalledWith('nativeChat:appended', {
      subscriptionId: 'drain-error',
      frame: {
        type: 'snapshot',
        messages: [],
        hasMore: false,
        error: 'Transcript unavailable'
      }
    })
  })

  it('omits error from the snapshot frame on a clean initial drain', () => {
    const pending = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(pending.promise)
    const renderer = createSender(6)

    subscribe(renderer.sender, 'drain-clean')
    initialSnapshot(0)([], false, 0)

    expect(renderer.sender.send).toHaveBeenCalledWith('nativeChat:appended', {
      subscriptionId: 'drain-clean',
      frame: {
        type: 'snapshot',
        messages: [],
        hasMore: false
      }
    })
  })

  it('forwards replayable lifecycle on the initial snapshot', () => {
    const pending = deferredSubscription()
    subscribeTranscript.mockReturnValueOnce(pending.promise)
    const renderer = createSender(7)
    const lifecycle = { state: 'completed', turnId: 'turn-1', timestamp: 42 } as const

    subscribe(renderer.sender, 'lifecycle')
    initialSnapshot(0)([], false, 0, undefined, lifecycle)

    expect(renderer.sender.send).toHaveBeenCalledWith('nativeChat:appended', {
      subscriptionId: 'lifecycle',
      frame: {
        type: 'snapshot',
        messages: [],
        hasMore: false,
        lifecycle
      }
    })
  })

  it('loads OpenClaw native context without starting a transcript watcher', async () => {
    const adapter = nativeSessionAdapters.get('openclaw')!
    const resume = vi
      .spyOn(adapter, 'resume')
      .mockResolvedValue({ runtimeSessionId: 'agent:rose:main', messages: [] })
    const renderer = createSender(8)
    try {
      subscribe(renderer.sender, 'openclaw-live', 'openclaw')
      await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce())
      expect(subscribeTranscript).not.toHaveBeenCalled()
      expect(renderer.sender.send).not.toHaveBeenCalled()
    } finally {
      renderer.destroy()
      resume.mockRestore()
    }
  })

  it('does not replace Grok ACP history with a filesystem snapshot on resubscribe', async () => {
    const renderer = createSender(9)
    try {
      subscribe(renderer.sender, 'grok-live', 'grok')
      await vi.waitFor(() => expect(_getNativeChatPendingSubscriptionCountForTest()).toBe(0))
      expect(subscribeTranscript).not.toHaveBeenCalled()
      expect(nativeSessionSubscriptions.get(renderer.sender.id)?.has('grok-live')).toBe(true)
    } finally {
      renderer.destroy()
    }
  })
})
