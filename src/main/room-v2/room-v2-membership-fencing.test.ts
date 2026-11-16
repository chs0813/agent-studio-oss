import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'

function revokeAndRejoin(f: ReturnType<typeof fixture>) {
  const member = f.repository.listMembers('room-a')[0]
  f.repository.putMember({ ...member, status: 'left', leftAt: NOW })
  f.repository.putMember(member)
}

describe('Room durable membership fencing', () => {
  it.each(['working', 'completed'] as const)(
    'rejects a late %s frame after remove and re-add at the same timestamp',
    async (state) => {
      const f = fixture()
      vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      await f.service.deliver(f.event)
      revokeAndRejoin(f)
      f.emit(f.frame(state))
      expect(f.repository.listEvents('room-a').events).toHaveLength(1)
      expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('unknown')
      expect(f.listeners.size).toBe(0)
    }
  )

  it('does not publish a creation that crossed removal and re-addition', async () => {
    const f = fixture()
    let finish!: (value: { runtimeSessionId: string; providerSessionId: string }) => void
    vi.mocked(f.adapter.createSession!).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const pending = f.service.deliver(f.event)
    revokeAndRejoin(f)
    finish({ runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' })
    expect((await pending).state).toBe('failed')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toBeNull()
    expect(f.adapter.send).not.toHaveBeenCalled()
  })

  it('rejects stale creation completion through the durable writer too', async () => {
    const f = fixture()
    await f.service.deliver(f.event)
    const claim = f.repository.getConversationCreation('room-a', 'agent-a')!
    const binding = f.repository.getConversationBinding('room-a', 'agent-a')!
    revokeAndRejoin(f)
    expect(() => f.repository.completeConversationCreation(claim.claimId, binding)).toThrow(
      'room_membership_generation_changed'
    )
    expect(() => f.repository.putConversationBinding(binding)).toThrow(
      'room_membership_generation_changed'
    )
  })

  it('checks the same generation inside the final reply transaction', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    await f.service.deliver(f.event)
    const binding = f.repository.getConversationBinding('room-a', 'agent-a')!
    const delivery = f.repository.listDeliveries(f.event.id)[0]
    revokeAndRejoin(f)
    expect(() =>
      f.repository.completeNativeDelivery({
        reply: {
          schemaVersion: 2,
          id: 'late',
          idempotencyKey: 'late',
          roomId: 'room-a',
          type: 'message',
          actor: { kind: 'agent', id: 'agent-a' },
          body: 'late',
          correlationId: f.event.correlationId,
          causationId: f.event.id,
          createdAt: NOW
        },
        binding: { ...binding, lastDeliveredSequence: f.event.sequence },
        delivery: { ...delivery, status: 'completed' }
      })
    ).toThrow('room_membership_generation_changed')
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.lastDeliveredSequence).toBe(0)
  })

  it('does not let repeated active writes reset or advance a membership generation', () => {
    const f = fixture()
    revokeAndRejoin(f)
    const member = f.repository.listMembers('room-a')[0]
    f.repository.putMember({ ...member, membershipEpoch: 0 })
    expect(f.repository.listMembers('room-a')[0]).toMatchObject({ membershipEpoch: 2 })
  })
})
