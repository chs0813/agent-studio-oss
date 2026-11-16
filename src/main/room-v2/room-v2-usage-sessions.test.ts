import { expect, it } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'

it('keeps original historical session attribution after a Room conversation is retired', () => {
  const repository = new RoomV2Repository(':memory:')
  const at = '2026-10-31T00:00:00Z'
  try {
    repository.createRoom({
      schemaVersion: 2,
      id: 'r',
      idempotencyKey: 'r',
      kind: 'group',
      title: 'R',
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'o' },
      createdAt: at,
      updatedAt: at
    })
    repository.putMember({
      schemaVersion: 2,
      roomId: 'r',
      agentId: 'a',
      role: 'member',
      status: 'active',
      joinedAt: at
    })
    repository.appendEvent({
      schemaVersion: 2,
      id: 'e',
      roomId: 'r',
      idempotencyKey: 'e',
      type: 'message',
      actor: { kind: 'operator', id: 'o' },
      correlationId: 'c',
      body: 'Test',
      createdAt: at
    })
    const binding = {
      schemaVersion: 2,
      roomId: 'r',
      agentId: 'a',
      provider: 'claude',
      sessionRef: 'old',
      status: 'active',
      capabilityEpoch: 0,
      lastDeliveredSequence: 0,
      updatedAt: at
    }
    repository.putConversationBinding(binding)
    repository.putDelivery({
      schemaVersion: 2,
      id: 'd',
      eventId: 'e',
      roomId: 'r',
      agentId: 'a',
      attemptId: 'attempt',
      status: 'completed',
      nativeSessionRef: 'old',
      updatedAt: at
    })
    repository.conversations.retire('r', 'a')
    repository.putConversationBinding({ ...binding, sessionRef: 'new' })
    const result = repository.readUsageSessions('2026-10-30T00:00:00Z')
    expect(result.truncated).toBe(false)
    expect(result.rows).toEqual(
      expect.arrayContaining([
        { roomId: 'r', agentId: 'a', sessionId: 'old' },
        { roomId: 'r', agentId: 'a', sessionId: 'new' }
      ])
    )
    expect(repository.readUsageSessions('2026-11-01T00:00:00Z').rows).toEqual([
      { roomId: 'r', agentId: 'a', sessionId: 'new' }
    ])
  } finally {
    repository.close()
  }
})
