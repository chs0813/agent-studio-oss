import { describe, expect, it } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { stable } from './room-v2-native-delivery-records'

const actor = { kind: 'operator' as const, id: 'owner' }
function enabled() {
  const f = fixture()
  f.repository.contextPolicy.configure('room-a', actor, {
    confidentiality: 'non_confidential',
    itemSessions: true,
    updatedAt: NOW
  })
  return f
}
function append(
  f: ReturnType<typeof fixture>,
  id: string,
  sourceRef?: RoomV2Event['sourceRef'],
  causationId?: string
) {
  return f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id,
    idempotencyKey: id,
    correlationId: 'topic',
    type: 'message',
    actor,
    subjectAgentId: 'agent-a',
    body: 'Continue',
    createdAt: NOW,
    ...(sourceRef ? { sourceRef } : {}),
    ...(causationId ? { causationId } : {})
  }).event
}

describe('durable event conversation scope', () => {
  it.each([
    'ticket',
    'workflow',
    'discussion_agenda',
    'discussion_review',
    'discussion_summary'
  ] as const)('identifies the original %s item', (kind) => {
    const f = enabled()
    const event = append(f, kind, { kind, id: 'topic' })
    expect(f.repository.eventScopes.resolve(event)).toBe(
      stable(kind.startsWith('discussion_') ? 'room-discussion' : `room-${kind}`, 'topic')
    )
  })

  it.each(['day', 'chat'] as const)(
    'uses the explicit %s item and pins old replies across a new item',
    (kind) => {
      const f = enabled()
      const first = f.repository.briefs.items.begin(
        'room-a',
        actor,
        { kind, title: 'First', idempotencyKey: 'first' },
        new Date(NOW)
      )
      const event = append(f, 'first-message')
      expect(f.repository.eventScopes.resolve(event)).toBe(first.id)
      const next = f.repository.briefs.items.begin(
        'room-a',
        actor,
        { kind: 'chat', title: 'Next', idempotencyKey: 'next' },
        new Date(NOW)
      )
      expect(f.repository.eventScopes.resolve(append(f, 'next-message'))).toBe(next.id)
      expect(f.repository.eventScopes.resolve(event)).toBe(first.id)
      expect(f.repository.eventScopes.resolve(append(f, 'late-reply', undefined, event.id))).toBe(
        first.id
      )
    }
  )

  it.each(['unclassified', 'confidential'] as const)(
    'keeps %s groups on legacy and fails closed on a later confidentiality change',
    (confidentiality) => {
      const f = fixture()
      f.repository.contextPolicy.configure('room-a', actor, {
        confidentiality,
        itemSessions: true,
        updatedAt: NOW
      })
      const event = append(f, 'private', { kind: 'ticket', id: 'sensitive' })
      expect(f.repository.eventScopes.resolve(event)).toBeNull()
      f.repository.contextPolicy.configure('room-a', actor, {
        confidentiality: 'non_confidential',
        itemSessions: true,
        updatedAt: NOW
      })
      expect(f.repository.eventScopes.resolve(event)).not.toBeNull()
      f.repository.contextPolicy.configure('room-a', actor, {
        confidentiality: 'confidential',
        itemSessions: false,
        updatedAt: NOW
      })
      expect(() => f.repository.eventScopes.resolve(event)).toThrow('room_item_sessions_disabled')
    }
  )
  it('starts an explicitly sourced new ticket even when it was caused by an older item', () => {
    const f = enabled()
    const parent = append(f, 'discussion', { kind: 'discussion_agenda', id: 'topic' })
    f.repository.eventScopes.resolve(parent)
    const ticket = append(f, 'ticket', { kind: 'ticket', id: 'new-work' }, parent.id)
    expect(f.repository.eventScopes.resolve(ticket)).toBe(stable('room-ticket', 'new-work'))
  })
})
