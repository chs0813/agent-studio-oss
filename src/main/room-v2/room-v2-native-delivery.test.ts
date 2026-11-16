import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { ROOM_NATIVE_REPLY_WAIT_MS, stable } from './room-v2-native-delivery-records'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'
import {
  listUndeliveredRoomMessages,
  resolveUndeliveredRoomMessage
} from './room-v2-undelivered-messages'

describe('isolated Room native delivery', () => {
  it('keeps permission reconnects undelivered without sending or marking an unknown result', async () => {
    const f = fixture()
    await f.conversations.open(f.event.roomId, f.event.subjectAgentId!)
    vi.mocked(f.adapter.resume).mockRejectedValue(new Error('native_tool_reconnect_required'))
    await expect(f.service.deliver(f.event)).resolves.toMatchObject({
      state: 'failed',
      reason: 'room_native_tool_reconnect_required'
    })
    expect(f.adapter.send).not.toHaveBeenCalled()
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'failed',
      reason: 'room_native_tool_reconnect_required'
    })
    expect(listUndeliveredRoomMessages(f.repository, f.event.roomId)).toHaveLength(1)
  })

  it('holds an owner-proven pre-execution quota refusal for recovery', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    f.emit({
      binding: f.frame('completed').binding,
      lifecycle: { state: 'interrupted', turnId: 'turn-a', timestamp: Date.parse(NOW) },
      error: 'rate_limit',
      quotaExhausted: true,
      quotaExecutionNotStarted: true,
      quotaIdentity: { provider: 'hermes', credentialRef: 'a'.repeat(64) }
    })
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'quota_exhausted',
      executionState: 'not_started',
      quotaIdentity: { provider: 'hermes', credentialRef: 'a'.repeat(64) }
    })
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('held')
    expect(f.repository.listAttentionItems('room-a')).toEqual([
      expect.objectContaining({ category: 'held', status: 'open' })
    ])
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('holds an explicit quota failure for original-turn review without resending', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    f.emit({
      ...f.frame('completed'),
      lifecycle: { state: 'interrupted', turnId: 'turn-a', timestamp: Date.parse(NOW) },
      error: 'rate_limit',
      quotaResetAt: '2026-10-30T16:30:00.000Z',
      quotaExhausted: true
    })
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'quota_exhausted',
      quotaResetAt: '2026-10-30T16:30:00.000Z'
    })
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('unknown')
    expect(f.repository.listAttentionItems('room-a')).toEqual([
      expect.objectContaining({ category: 'human_required', status: 'open' })
    ])
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })
  it('emits correlated, content-free delivery and terminal receipts', async () => {
    const records: unknown[] = []
    setActiveSink({ push: (record) => records.push(record), flush: () => {}, close: () => {} })
    try {
      const { adapter, service, event, emit, frame } = fixture()
      Object.defineProperty(adapter, 'turnCorrelation', { value: 'session' })
      Object.defineProperty(adapter, 'exactSessionTurn', { value: true })
      adapter.sendWithReceipt = vi.fn(async () => {
        emit(frame('completed'))
        return { turnId: 'turn-a' }
      })

      await service.deliver(event)
      const serialized = JSON.stringify(records)
      expect(serialized).toContain('room.native_delivery')
      expect(serialized).toContain('completed')
      expect(serialized).toContain('room_ref')
      expect(serialized).toContain('wake_ref')
      expect(serialized).not.toContain('Reply with OK')
      expect(serialized).not.toContain('room-a')
      expect(serialized).not.toContain('stored-a')
    } finally {
      _resetTracerForTests()
    }
  })

  it('acknowledges provider turns without waiting for their terminal receipt', async () => {
    const { adapter, service, event } = fixture()
    adapter.sendWithReceipt = vi.fn(() => new Promise<{ turnId: string }>(() => {}))

    await expect(service.deliver(event)).resolves.toMatchObject({ state: 'completed' })
    expect(adapter.send).toHaveBeenCalledOnce()
    expect(adapter.sendWithReceipt).not.toHaveBeenCalled()
  })

  it('blocks session-only correlation before creating or sending a Room conversation', async () => {
    const { adapter, service, event, repository } = fixture()
    Object.defineProperty(adapter, 'turnCorrelation', { value: 'session' })
    await expect(service.deliver(event)).rejects.toThrow('room_native_turn_correlation_unsupported')
    expect(adapter.createSession).not.toHaveBeenCalled()
    expect(adapter.send).not.toHaveBeenCalled()
    expect(repository.getConversationCreation(event.roomId, event.subjectAgentId!)).toBeNull()
  })

  it('keeps a message that failed before reaching the Agent as an open undelivered item', async () => {
    const { adapter, service, event, repository } = fixture()
    Object.defineProperty(adapter, 'turnCorrelation', { value: 'session' })
    await expect(service.deliver(event)).rejects.toThrow('room_native_turn_correlation_unsupported')
    await expect(service.deliver(event)).rejects.toThrow('room_native_turn_correlation_unsupported')
    const [delivery] = repository.listDeliveries(event.id)
    expect(delivery).toMatchObject({
      agentId: event.subjectAgentId,
      status: 'failed',
      reason: 'room_native_turn_correlation_unsupported'
    })
    const items = repository.listAttentionItems(event.roomId)
    expect(items).toEqual([
      expect.objectContaining({
        category: 'delivery_failed',
        status: 'open',
        source: { kind: 'event', id: event.id }
      })
    ])
    expect(listUndeliveredRoomMessages(repository, event.roomId)).toEqual([
      expect.objectContaining({
        eventId: event.id,
        agentId: event.subjectAgentId,
        body: event.body,
        reason: 'room_native_turn_correlation_unsupported'
      })
    ])
    resolveUndeliveredRoomMessage(repository, event.roomId, items[0]!.id, 'cancelled', NOW)
    expect(listUndeliveredRoomMessages(repository, event.roomId)).toEqual([])
    expect(repository.listDeliveries(event.id)[0]?.status).toBe('cancelled')
  })

  it('accepts an explicitly serialized session turn with a terminal receipt', async () => {
    const { adapter, service, event, emit, frame, repository } = fixture()
    Object.defineProperty(adapter, 'turnCorrelation', { value: 'session' })
    Object.defineProperty(adapter, 'exactSessionTurn', { value: true })
    adapter.sendWithReceipt = vi.fn(async () => {
      emit(frame('working'))
      emit(frame('completed'))
      return { turnId: 'turn-a' }
    })

    await expect(service.deliver(event)).resolves.toMatchObject({ state: 'completed' })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(adapter.sendWithReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'stored-a' }),
      'Reply with OK',
      undefined
    )
    expect(
      repository.listEvents('room-a').events.filter((entry) => entry.actor.kind === 'agent')
    ).toHaveLength(1)
  })

  it.each(['expired', 'kernel_write_failed'])(
    'fences the Room binding despite %s',
    async (mode) => {
      vi.useFakeTimers()
      const { adapter, service, event, kernel, repository, listeners, coordinator } = fixture()
      vi.mocked(adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      const receipt = await service.deliver(event)
      expect(() => coordinator.cancel(receipt.wakeId)).toThrow(
        'collaboration_wake_domain_owner_required'
      )
      if (mode === 'expired') {
        kernel.recordWakeReceipt({ ...receipt, state: 'expired' })
      } else {
        vi.spyOn(kernel, 'recordWakeReceipt').mockImplementation(() => {
          throw new Error('fixture kernel write failure')
        })
      }
      await vi.advanceTimersByTimeAsync(ROOM_NATIVE_REPLY_WAIT_MS + 1)
      expect(repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
      expect(listeners.size).toBe(0)
    }
  )

  it('ignores a late previous completion even when it arrives before this send acknowledgment', async () => {
    const { service, event, adapter, emit, frame, repository } = fixture()
    vi.mocked(adapter.send).mockImplementation(async () => {
      emit(frame('completed', 'late A', 'old-turn'))
      emit(frame('completed', 'this B', 'new-turn'))
      return { turnId: 'new-turn' }
    })
    await service.deliver(event)
    expect(
      repository
        .listEvents('room-a')
        .events.filter((entry) => entry.actor.kind === 'agent')
        .map((entry) => entry.body)
    ).toEqual(['this B'])
  })

  it('generic lifecycle cannot mark a Room wake done before the domain writer commits', async () => {
    const { service, event, adapter, emit, frame, repository, coordinator } = fixture()
    adapter.onEvent((frame) => coordinator.applyNativeSessionEvent(frame))
    vi.spyOn(repository, 'completeNativeDelivery').mockImplementation(() => {
      throw new Error('fixture database failure')
    })
    vi.mocked(adapter.send).mockImplementation(async () => {
      emit(frame('working'))
      emit(frame('completed'))
      return { turnId: 'turn-a' }
    })
    expect((await service.deliver(event)).state).toBe('unknown')
    expect(
      repository.listEvents('room-a').events.filter((entry) => entry.actor.kind === 'agent')
    ).toHaveLength(0)
  })

  it('holds a reply if membership is revoked while the provider is running', async () => {
    const { service, event, adapter, emit, frame, repository } = fixture()
    vi.mocked(adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    await service.deliver(event)
    repository.putMember({ ...repository.listMembers('room-a')[0], status: 'left', leftAt: NOW })
    emit(frame('completed'))
    expect(repository.listEvents('room-a').events).toHaveLength(1)
    expect(repository.listDeliveries(event.id)[0]?.status).toBe('unknown')
  })

  it.each(['timeout', 'close', 'setup'])(
    'releases listeners despite %s persistence failure',
    async (mode) => {
      vi.useFakeTimers()
      const { service, event, adapter, repository, listeners } = fixture()
      vi.mocked(adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      if (mode !== 'setup') {
        await service.deliver(event)
      }
      vi.spyOn(repository, 'putDelivery').mockImplementation(() => {
        throw new Error('fixture failure')
      })
      if (mode === 'timeout') {
        await vi.advanceTimersByTimeAsync(ROOM_NATIVE_REPLY_WAIT_MS + 1)
      } else if (mode === 'close') {
        await expect(service.close()).resolves.toBeUndefined()
      } else {
        await expect(service.deliver(event)).rejects.toThrow()
      }
      expect(listeners.size).toBe(0)
      expect(adapter.close).not.toHaveBeenCalled()
    }
  )

  it('uses the shared wake owner and persists one final reply, then releases its listener', async () => {
    const { service, repository, event, adapter, listeners, kernel } = fixture()
    const receipt = await service.deliver(event)
    expect(receipt.state).toBe('completed')
    expect(kernel.listWakeRequests()).toHaveLength(1)
    expect(adapter.send).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'stored-a', agentInstanceId: 'research' }),
      'Reply with OK',
      undefined
    )
    const replies = repository
      .listEvents('room-a')
      .events.filter((entry) => entry.actor.kind === 'agent')
    expect(replies).toHaveLength(1)
    expect(replies[0]).toMatchObject({
      body: 'OK',
      causationId: event.id,
      actor: { kind: 'agent', id: 'agent-a' }
    })
    expect(repository.listDeliveries(event.id)[0]?.status).toBe('completed')
    expect(listeners.size).toBe(0)
    expect(adapter.close).not.toHaveBeenCalled()
  })

  it('does not execute an unaddressed, forged, or non-operator message', async () => {
    const { service, event, adapter } = fixture()
    await expect(service.deliver({ ...event, subjectAgentId: undefined })).rejects.toThrow(
      'room_native_message_not_addressed'
    )
    await expect(service.deliver({ ...event, body: 'forged' })).rejects.toThrow(
      'room_native_message_not_persisted'
    )
    await expect(
      service.deliver({ ...event, actor: { kind: 'agent', id: 'agent-a' } })
    ).rejects.toThrow('room_native_message_not_persisted')
    expect(adapter.createSession).not.toHaveBeenCalled()
  })

  it('replay returns the durable receipt without resending or duplicating a reply', async () => {
    const { service, event, adapter, repository } = fixture()
    await service.deliver(event)
    await service.deliver(event)
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(
      repository.listEvents('room-a').events.filter((entry) => entry.actor.kind === 'agent')
    ).toHaveLength(1)
  })

  it('does not route private, other-profile, other-provider or old-turn frames into this Room', async () => {
    const { service, event, adapter, emit, frame, repository } = fixture()
    vi.mocked(adapter.send).mockImplementation(async () => {
      emit(frame('working', 'partial'))
      emit({ ...frame('completed', 'private'), binding: { agent: 'hermes', sessionId: 'private' } })
      emit({
        ...frame('completed', 'profile'),
        binding: { agent: 'hermes', sessionId: 'stored-a', agentInstanceId: 'other' }
      })
      emit({
        ...frame('completed', 'provider'),
        binding: { agent: 'codex', sessionId: 'stored-a' }
      })
      emit(frame('completed', 'old', 'previous-turn'))
      emit(frame('completed', 'correct'))
      return { turnId: 'turn-a' }
    })
    await service.deliver(event)
    expect(
      repository
        .listEvents('room-a')
        .events.filter((entry) => entry.actor.kind === 'agent')
        .map((entry) => entry.body)
    ).toEqual(['correct'])
  })

  it('keeps streaming transient until a terminal frame and holds completion without text', async () => {
    const { service, event, adapter, emit, binding, frame, repository, listeners } = fixture()
    vi.mocked(adapter.send).mockImplementation(async () => {
      emit(frame('working', ''))
      return { turnId: 'turn-a' }
    })
    const receipt = await service.deliver(event)
    expect(receipt.state).toBe('running')
    expect(repository.listEvents('room-a').events).toHaveLength(1)
    emit({
      binding,
      lifecycle: { state: 'completed', turnId: 'turn-a', timestamp: Date.parse(NOW) }
    })
    expect(repository.listDeliveries(event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'room_native_reply_missing'
    })
    expect(listeners.size).toBe(0)
  })

  it('cleans listeners on timeout/close without closing the shared provider adapter', async () => {
    vi.useFakeTimers()
    const { service, event, adapter, listeners, repository } = fixture()
    vi.mocked(adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    await service.deliver(event)
    expect(listeners.size).toBe(1)
    await vi.advanceTimersByTimeAsync(ROOM_NATIVE_REPLY_WAIT_MS + 1)
    expect(listeners.size).toBe(0)
    const delivery = repository.listDeliveries(event.id)[0]
    expect(delivery?.status).toBe('unknown')
    // The operator gets a recovery entry at once, not only after a restart.
    expect(repository.listAttentionItems('room-a')).toEqual([
      expect.objectContaining({
        id: stable('room-recovery', delivery!.wakeId!),
        category: 'human_required',
        status: 'open',
        source: { kind: 'delivery', id: delivery!.id }
      })
    ])
    expect(adapter.close).not.toHaveBeenCalled()
  })

  it('records an uncertain send and never falls back or automatically retries', async () => {
    const { service, event, adapter, repository, listeners } = fixture()
    vi.mocked(adapter.send).mockRejectedValue(new Error('raw-private-detail'))
    await service.deliver(event)
    await service.deliver(event)
    expect(repository.listDeliveries(event.id)[0]).toMatchObject({
      status: 'unknown',
      reason: 'room_native_send_unconfirmed'
    })
    expect(adapter.send).toHaveBeenCalledTimes(1)
    expect(listeners.size).toBe(0)
  })
})
