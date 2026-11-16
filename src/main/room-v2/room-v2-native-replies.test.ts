import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'

const NOW = '2026-08-30T08:00:00.000Z'
let repository: RoomV2Repository | undefined
afterEach(() => {
  repository?.close()
})
function fixture() {
  repository = new RoomV2Repository(':memory:')
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Group',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: NOW,
    updatedAt: NOW
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'agent',
    role: 'member',
    status: 'active',
    joinedAt: NOW
  })
  const binding = repository.putConversationBinding({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'agent',
    provider: 'codex',
    sessionRef: 'thread',
    status: 'active',
    capabilityEpoch: 1,
    lastDeliveredSequence: 0,
    updatedAt: NOW
  })
  const reply = {
    schemaVersion: 2,
    id: 'reply',
    roomId: 'room',
    idempotencyKey: 'reply',
    type: 'message',
    actor: { kind: 'agent', id: 'agent' },
    body: 'OK',
    correlationId: 'correlation',
    causationId: 'event',
    createdAt: NOW
  }
  repository.appendEvent({
    ...reply,
    id: 'event',
    idempotencyKey: 'event',
    actor: { kind: 'operator', id: 'owner' },
    causationId: undefined
  })
  const delivery = {
    schemaVersion: 2 as const,
    id: 'delivery',
    roomId: 'room',
    agentId: 'agent',
    eventId: 'event',
    attemptId: 'attempt',
    status: 'completed' as const,
    updatedAt: NOW
  }
  return { repository, binding, reply, delivery }
}

describe('atomic Room native reply writer', () => {
  it('rejects a native Agent reply forged as the operator even with the operator source marker', () => {
    const { repository, binding, reply, delivery } = fixture()
    expect(() =>
      repository.completeNativeDelivery({
        reply: {
          ...reply,
          actor: { kind: 'operator', id: 'studio:local-user' },
          knowledgeApprovalOrigin: 'operator-review'
        },
        binding,
        delivery
      })
    ).toThrow('room_native_completion_identity_conflict')
    expect(repository.listEvents('room').events).toHaveLength(1)
  })
  it('does not publish any reply or cursor when the final delivery write fails validation', () => {
    const { repository, binding, reply, delivery } = fixture()
    const listener = vi.fn()
    repository.subscribeRoomEvents('room', listener)
    expect(() =>
      repository.completeNativeDelivery({
        reply,
        binding: { ...binding, lastDeliveredSequence: 3 },
        delivery: { ...delivery, updatedAt: 'invalid' }
      })
    ).toThrow()
    expect(repository.listEvents('room').events).toHaveLength(1)
    expect(repository.getConversationBinding('room', 'agent')?.lastDeliveredSequence).toBe(0)
    expect(listener).not.toHaveBeenCalled()
    repository.completeNativeDelivery({
      reply,
      binding: { ...binding, lastDeliveredSequence: 3 },
      delivery
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(repository.listDeliveries('event')[0]?.status).toBe('completed')
  })

  it('rechecks revoked membership inside the completion transaction', () => {
    const { repository, binding, reply, delivery } = fixture()
    repository.putMember({ ...repository.listMembers('room')[0], status: 'left', leftAt: NOW })
    expect(() => repository.completeNativeDelivery({ reply, binding, delivery })).toThrow(
      'room_native_completion_revoked'
    )
    expect(repository.listEvents('room').events).toHaveLength(1)
  })
})
