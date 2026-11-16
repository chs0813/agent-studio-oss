import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('Room pending native-call lifetime', () => {
  it('does not claim or dispatch after closing during native metadata preparation', async () => {
    const f = fixture()
    const metadata = deferred<void>()
    const conversations = new RoomV2NativeConversations(f.repository, {
      adapters: new Map([['hermes', f.adapter]]),
      resolveContext: f.resolveContext,
      prepareContext: () => metadata.promise
    })
    const service = new RoomV2NativeDelivery({
      settleExitedBusyWake: new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
        .settleExitedBusyWake,
      repository: f.repository,
      kernel: f.kernel,
      coordinator: f.coordinator,
      conversations,
      now: () => new Date(NOW)
    })
    const delivery = service.deliver(f.event)
    const rejected = expect(delivery).rejects.toThrow('room_native_delivery_closed')
    await service.close()
    metadata.resolve()
    await rejected
    expect(f.kernel.listWakeRequests()).toEqual([])
    expect(f.repository.getConversationCreation('room-a', 'agent-a')).toBeNull()
    expect(f.adapter.createSession).not.toHaveBeenCalled()
  })

  it('does not create a claim or call any provider for a pre-aborted open', async () => {
    const f = fixture()
    await expect(
      f.conversations.open('room-a', 'agent-a', AbortSignal.abort(new Error('already closed')))
    ).rejects.toThrow('already closed')
    expect(f.repository.getConversationCreation('room-a', 'agent-a')).toBeNull()
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(f.adapter.createSession).not.toHaveBeenCalled()
    expect(f.adapter.resume).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)(
    'discards a late create %s after both SQLite stores really close',
    async (completion) => {
      const f = fixture()
      const native = deferred<{ runtimeSessionId: string; providerSessionId: string }>()
      vi.mocked(f.adapter.createSession!).mockReturnValue(native.promise)
      const delivery = f.service.deliver(f.event)
      await f.service.close()
      expect((await delivery).state).toBe('failed')
      const publish = vi.spyOn(f.repository, 'completeConversationCreation')
      const hold = vi.spyOn(f.repository, 'holdConversationCreation')
      const read = vi.spyOn(f.kernel, 'getWakeReceipt')
      for (const store of [f.repository, f.kernel]) {
        const close = store.close.bind(store)
        let closed = false
        vi.spyOn(store, 'close').mockImplementation(() => {
          if (!closed) {
            closed = true
            close()
          }
        })
        store.close()
      }
      if (completion === 'resolve') {
        native.resolve({ runtimeSessionId: 'late', providerSessionId: 'late' })
      } else {
        native.reject(new Error('late reject after database closure'))
      }
      await new Promise((resolve) => setImmediate(resolve))
      expect(publish).not.toHaveBeenCalled()
      expect(hold).not.toHaveBeenCalled()
      expect(read).not.toHaveBeenCalled()
      expect(f.adapter.send).not.toHaveBeenCalled()
    }
  )

  it('limits open to the remaining wake deadline, not a fresh one minute', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW).getTime() + 290_000)
    const f = fixture(() => new Date())
    vi.mocked(f.adapter.createSession!).mockReturnValue(new Promise(() => {}))
    let receipt: { state: string } | undefined
    const pending = f.service.deliver(f.event).then((value) => {
      receipt = value
    })
    await vi.advanceTimersByTimeAsync(10_001)
    expect(receipt?.state).toBe('failed')
    await pending
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps waiting for a reply that finishes after the wake start window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW).getTime() + 290_000)
    const f = fixture(() => new Date())
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    // Why: an Agent waiting on approvals routinely answers after the 5-minute start window.
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    f.emit(f.frame('completed'))
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('completed')
    expect(f.repository.listEvents('room-a').events).toHaveLength(2)
    expect(f.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['resume', 'send'] as const)(
    'drains pending %s before either store can be closed',
    async (method) => {
      const f = fixture()
      let event = f.event
      if (method === 'resume') {
        await f.service.deliver(event)
        const { sequence: _sequence, ...draft } = event
        event = f.repository.appendEvent({
          ...draft,
          id: 'close-next',
          idempotencyKey: 'close-next'
        }).event
      }
      const native = deferred<never>()
      vi.mocked(f.adapter[method]).mockReturnValue(native.promise)
      let settled = false
      const delivery = f.service.deliver(event).then(() => {
        settled = true
      })
      await vi.waitFor(() => expect(f.adapter[method]).toHaveBeenCalled())
      await f.service.close()
      expect(settled).toBe(true)
      const read = vi.spyOn(f.kernel, 'getWakeReceipt')
      read.mockClear()
      native.reject(new Error('late result after stores closed'))
      await delivery
      await Promise.resolve()
      expect(read).not.toHaveBeenCalled()
      expect(f.listeners.size).toBe(0)
      expect(f.adapter.abort).not.toHaveBeenCalled()
      expect(f.adapter.close).not.toHaveBeenCalled()
    }
  )

  it('bounds stalled create and ignores its late native identity', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const native = deferred<{ runtimeSessionId: string; providerSessionId: string }>()
    vi.mocked(f.adapter.createSession!).mockReturnValue(native.promise)
    let receipt: { state: string } | undefined
    const delivered = f.service.deliver(f.event).then((value) => {
      receipt = value
    })
    await vi.advanceTimersByTimeAsync(60_001)
    expect(receipt?.state).toBe('failed')
    expect(f.repository.getConversationCreation('room-a', 'agent-a')).toMatchObject({
      state: 'needs_attention',
      interruptedAt: NOW
    })
    native.resolve({ runtimeSessionId: 'late-runtime', providerSessionId: 'late-session' })
    await delivered
    await vi.advanceTimersByTimeAsync(0)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(f.adapter.send).not.toHaveBeenCalled()
    expect(f.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drains pending create on close without waiting for a provider reply', async () => {
    const f = fixture()
    const native = deferred<{ runtimeSessionId: string; providerSessionId: string }>()
    vi.mocked(f.adapter.createSession!).mockReturnValue(native.promise)
    let settled = false
    const delivery = f.service.deliver(f.event).then(() => {
      settled = true
    })
    await f.service.close()
    expect(settled).toBe(true)
    const claim = f.repository.getConversationCreation('room-a', 'agent-a')
    expect(claim).toMatchObject({ state: 'needs_attention', interruptedAt: NOW })
    native.resolve({ runtimeSessionId: 'late-runtime', providerSessionId: 'late-session' })
    await delivery
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(f.adapter.send).not.toHaveBeenCalled()
    expect(f.adapter.abort).not.toHaveBeenCalled()
    expect(f.adapter.close).not.toHaveBeenCalled()
  })

  it('bounds resume and never sends into a late resumed handle', async () => {
    vi.useFakeTimers()
    const f = fixture()
    await f.service.deliver(f.event)
    const { sequence: _sequence, ...draft } = f.event
    const event = f.repository.appendEvent({ ...draft, id: 'next', idempotencyKey: 'next' }).event
    const native = deferred<{ runtimeSessionId: string; messages: [] }>()
    vi.mocked(f.adapter.resume).mockReturnValue(native.promise)
    let receipt: { state: string } | undefined
    const delivered = f.service.deliver(event).then((value) => {
      receipt = value
    })
    await vi.advanceTimersByTimeAsync(60_001)
    expect(receipt?.state).toBe('failed')
    native.resolve({ runtimeSessionId: 'late-resume', messages: [] })
    await delivered
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toMatchObject({
      status: 'active',
      sessionRef: 'stored-a'
    })
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('also settles a send that never acknowledges its turn', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const native = deferred<{ turnId: string }>()
    vi.mocked(f.adapter.send).mockReturnValue(native.promise)
    let receipt: { state: string } | undefined
    const delivery = f.service.deliver(f.event).then((value) => {
      receipt = value
    })
    await vi.advanceTimersByTimeAsync(300_001)
    expect(receipt?.state).toBe('unknown')
    native.reject(new Error('late provider rejection'))
    await delivery
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
