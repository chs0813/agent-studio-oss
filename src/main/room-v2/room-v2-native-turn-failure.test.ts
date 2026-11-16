import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'

describe('Room distinguishes a proved failed turn from lost contact', () => {
  it('keeps the failed wake failed and accepts a different later notification', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    f.emit({
      binding: f.binding,
      error: 'Provider capacity unavailable',
      terminalFailure: true,
      lifecycle: { state: 'interrupted', turnId: 'turn-a', timestamp: Date.parse(NOW) }
    })
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('failed')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('failed')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    const next = f.repository.appendEvent({
      schemaVersion: 2,
      roomId: f.event.roomId,
      id: 'next-message',
      idempotencyKey: 'next-message',
      type: 'message',
      actor: f.event.actor,
      subjectAgentId: f.event.subjectAgentId,
      body: 'Respond to this different notification',
      correlationId: 'next-notification',
      createdAt: NOW
    }).event
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-b' })
    const later = await f.service.deliver(next)
    f.emit(f.frame('completed', 'NEXT', 'turn-b'))
    expect(f.kernel.getWakeReceipt(later.wakeId)?.state).toBe('completed')
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('failed')
    expect(f.adapter.send).toHaveBeenCalledTimes(2)
  })

  it.each(['', undefined])(
    'records proven failure independently of error prose %j',
    async (error) => {
      const f = fixture()
      vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      const receipt = await f.service.deliver(f.event)
      f.emit({
        binding: f.binding,
        error,
        terminalFailure: true,
        lifecycle: { state: 'interrupted', turnId: 'turn-a', timestamp: Date.parse(NOW) }
      })
      expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('failed')
      expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('failed')
      expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
      expect(f.adapter.send).toHaveBeenCalledTimes(1)
    }
  )

  it('retains unknown and the stale binding when transport loss has no provider proof', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    f.emit({
      binding: f.binding,
      error: 'Transport disconnected',
      lifecycle: { state: 'interrupted', turnId: 'turn-a', timestamp: Date.parse(NOW) }
    })
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).toBe('unknown')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
  })

  it('does not apply proof for another native turn', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const receipt = await f.service.deliver(f.event)
    f.emit({
      binding: f.binding,
      error: 'Provider failure in a different turn',
      terminalFailure: true,
      lifecycle: { state: 'interrupted', turnId: 'other-turn', timestamp: Date.parse(NOW) }
    })
    expect(f.kernel.getWakeReceipt(receipt.wakeId)?.state).not.toBe('failed')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  })
})
