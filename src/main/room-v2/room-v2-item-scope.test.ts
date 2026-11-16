import { describe, expect, it } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'

const at = '2026-11-08T04:00:00.000Z'
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom({
    schemaVersion: 2,
    id: 'engineering',
    idempotencyKey: 'engineering',
    kind: 'group',
    title: 'Engineering',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'engineering',
    agentId: 'agent',
    role: 'owner',
    status: 'active',
    joinedAt: at
  })
  return repository
}

describe('Room item confidentiality and binding scope', () => {
  it('fails closed for an unclassified or confidential room', () => {
    const repository = fixture()
    try {
      expect(() => repository.itemConversations('engineering', 'ticket-1')).toThrow(
        'room_item_sessions_disabled'
      )
      repository.contextPolicy.configure(
        'engineering',
        { kind: 'operator', id: 'owner' },
        {
          confidentiality: 'confidential',
          itemSessions: true,
          updatedAt: at
        }
      )
      expect(() => repository.itemConversations('engineering', 'ticket-1')).toThrow(
        'room_item_sessions_disabled'
      )
    } finally {
      repository.close()
    }
  })

  it('rejects policy changes by a non-owner', () => {
    const repository = fixture()
    try {
      expect(() =>
        repository.contextPolicy.configure(
          'engineering',
          { kind: 'agent', id: 'outsider' },
          {
            confidentiality: 'non_confidential',
            itemSessions: true,
            updatedAt: at
          }
        )
      ).toThrow('room_context_policy_forbidden')
    } finally {
      repository.close()
    }
  })

  it.each(['/tmp/folder', '/tmp/worktrees/topic', '/srv/ssh/workspace'])(
    'keeps item and legacy identities separate in %s',
    (cwd) => {
      const repository = fixture()
      try {
        repository.contextPolicy.configure(
          'engineering',
          { kind: 'operator', id: 'owner' },
          {
            confidentiality: 'non_confidential',
            itemSessions: true,
            updatedAt: at
          }
        )
        const one = repository.itemConversations('engineering', 'ticket-1')
        const two = repository.itemConversations('engineering', 'ticket-2')
        const context = { provider: 'hermes', cwd, agentInstanceId: null, model: null }
        repository.claimConversationCreation({
          roomId: 'engineering',
          agentId: 'agent',
          claimId: 'legacy-claim',
          context,
          createdAt: at
        })
        repository.completeConversationCreation('legacy-claim', {
          schemaVersion: 2,
          roomId: 'engineering',
          agentId: 'agent',
          provider: 'hermes',
          sessionRef: 'legacy-session',
          status: 'active',
          capabilityEpoch: 1,
          membershipEpoch: 0,
          lastDeliveredSequence: 0,
          updatedAt: at
        })
        one.claim({
          roomId: 'engineering',
          agentId: 'agent',
          claimId: 'one',
          context,
          createdAt: at
        })
        two.claim({
          roomId: 'engineering',
          agentId: 'agent',
          claimId: 'two',
          context,
          createdAt: at
        })
        one.complete('one', {
          schemaVersion: 2,
          roomId: 'engineering',
          agentId: 'agent',
          provider: 'hermes',
          sessionRef: 'session-1',
          status: 'active',
          capabilityEpoch: 1,
          membershipEpoch: 0,
          lastDeliveredSequence: 0,
          updatedAt: at
        })
        expect(one.binding('engineering', 'agent')?.sessionRef).toBe('session-1')
        expect(two.binding('engineering', 'agent')).toBeNull()
        expect(repository.conversations.holdInterrupted(at)).toBe(1)
        expect(two.get('engineering', 'agent')?.state).toBe('needs_attention')
        expect(() => one.get('another-room', 'agent')).toThrow('room_item_scope_mismatch')
        expect(repository.getConversationBinding('engineering', 'agent')?.sessionRef).toBe(
          'legacy-session'
        )
        repository.contextPolicy.configure(
          'engineering',
          { kind: 'operator', id: 'owner' },
          {
            confidentiality: 'confidential',
            itemSessions: false,
            updatedAt: at
          }
        )
        expect(() =>
          one.claim({
            roomId: 'engineering',
            agentId: 'agent',
            claimId: 'three',
            context,
            createdAt: at
          })
        ).toThrow('room_item_sessions_disabled')
      } finally {
        repository.close()
      }
    }
  )
})
