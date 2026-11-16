import { expect, it, vi } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'
import { RoomDiscussionEvents } from './room-v2-discussion-events'
import { ROOM_MODE_DEFAULTS } from '../../shared/room-v2-mode-defaults'

it('surfaces an oversized report context without truncating decisions or repeatedly calling the moderator', () => {
  const repository = new RoomV2Repository(':memory:')
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'moderator',
    status: 'active',
    joinedAt: at
  })
  const start = repository.appendEvent({
    schemaVersion: 2,
    id: 'start',
    idempotencyKey: 'start',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    correlationId: 'start',
    body: '议题',
    createdAt: at
  }).event
  const deliver = vi.fn(async () => {
    throw new Error('unexpected_model_call')
  })
  const writer = new RoomDiscussionEvents({
    repository,
    defaults: () => ROOM_MODE_DEFAULTS,
    deliver,
    check: () => {}
  })
  try {
    writer.summarize(start, 'x'.repeat(12_000), 3)
    writer.summarize(start, 'x'.repeat(12_000), 3)
    expect(deliver).not.toHaveBeenCalled()
    expect(repository.listAttentionItems('room')).toHaveLength(1)
    expect(repository.listEvents('room').events.at(-1)?.body).toContain('拆分议题')
  } finally {
    repository.close()
  }
})
