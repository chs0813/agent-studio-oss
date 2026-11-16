import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'

describe('Room pre-provider validation', () => {
  it('awaits original metadata before resolving context and does not create after a metadata failure', async () => {
    const f = fixture()
    let prepared = false
    const resolveContext = vi.fn(() => {
      if (!prepared) {
        throw new Error('metadata_not_ready')
      }
      return f.resolveContext()
    })
    const prepareContext = vi.fn(async () => {
      prepared = true
    })
    const conversations = new RoomV2NativeConversations(f.repository, {
      adapters: new Map([['hermes', f.adapter]]),
      resolveContext,
      prepareContext
    })
    await conversations.open('room-a', 'agent-a')
    expect(prepareContext).toHaveBeenCalledWith('agent-a')
    expect(resolveContext).toHaveBeenCalled()
    const other = new RoomV2NativeConversations(f.repository, {
      adapters: new Map([['hermes', f.adapter]]),
      resolveContext,
      prepareContext: async () => {
        throw new Error('original_metadata_unavailable')
      }
    })
    await expect(other.open('room-a', 'agent-a')).rejects.toThrow('original_metadata_unavailable')
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('rejects a revoked member without creating a wake or staling the existing binding', async () => {
    const f = fixture()
    await f.service.deliver(f.event)
    const binding = f.repository.getConversationBinding('room-a', 'agent-a')
    const { sequence: _sequence, ...draft } = f.event
    const event = f.repository.appendEvent({
      ...draft,
      id: 'second',
      idempotencyKey: 'second'
    }).event
    f.repository.putMember({
      ...f.repository.listMembers('room-a')[0],
      status: 'left',
      leftAt: NOW
    })
    await expect(f.service.deliver(event)).rejects.toThrow('room_creation_member_inactive')
    expect(f.repository.listDeliveries(event.id)).toEqual([])
    expect(f.kernel.listWakeRequests()).toHaveLength(1)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toEqual(binding)
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('validates adapter readiness before claiming a wake', async () => {
    const f = fixture()
    Object.defineProperty(f.adapter, 'capabilities', {
      value: { ...f.adapter.capabilities, send: false }
    })
    await expect(f.service.deliver(f.event)).rejects.toThrow('room_native_provider_not_ready')
    expect(f.kernel.listWakeRequests()).toEqual([])
    expect(f.adapter.createSession).not.toHaveBeenCalled()
  })

  it('records the message as unsent while keeping an ambiguous session creation fenced', async () => {
    const f = fixture()
    vi.mocked(f.adapter.createSession!).mockRejectedValue(new Error('provider disconnected'))
    expect((await f.service.deliver(f.event)).state).toBe('failed')
    expect((await f.service.deliver(f.event)).state).toBe('failed')
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
  })

  it('does not commit a reply after a native owner change during execution', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    await f.service.deliver(f.event)
    f.resolveContext.mockReturnValue({
      ...f.resolveContext(),
      ownerRef: `native-owner:v1:${'b'.repeat(64)}`
    })
    f.emit(f.frame('completed'))
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('unknown')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.listeners.size).toBe(0)
  })

  it('replays a durable receipt after revocation without reopening or changing binding state', async () => {
    const f = fixture()
    const receipt = await f.service.deliver(f.event)
    const binding = f.repository.getConversationBinding('room-a', 'agent-a')
    f.repository.putMember({
      ...f.repository.listMembers('room-a')[0],
      status: 'left',
      leftAt: NOW
    })
    expect(await f.service.deliver(f.event)).toEqual(receipt)
    expect(f.kernel.listWakeRequests()).toHaveLength(1)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toEqual(binding)
    expect(f.adapter.resume).not.toHaveBeenCalled()
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })
})
