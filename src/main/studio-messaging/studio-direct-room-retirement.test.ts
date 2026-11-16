import { afterEach, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { retireLegacyDirectRooms } from './studio-direct-room-retirement'

const opened: RoomV2Repository[] = []
afterEach(() => {
  for (const repo of opened.splice(0)) {
    repo.close()
  }
})
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  opened.push(repository)
  const agents: ManagedAgentInstance[] = ['a', 'b'].map((id) => ({
    id,
    system: 'codex',
    displayName: id,
    workspaceId: id,
    workspacePath: `/work/${id}`,
    createdAt: '2026-10-31T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }))
  const rooms = new RoomV2ProductService(repository, { listAgents: () => agents })
  const { room } = rooms.createRoom({
    title: 'Legacy pair',
    mode: 'group',
    memberAgentIds: ['a', 'b'],
    defaultPolicy: 'all_answer',
    idempotencyKey: 'agent-direct-pair'
  })
  let proven = true
  const deps = {
    repository,
    rooms,
    supported: () => true,
    messages: { hasRepliedPair: () => proven, subscribe: () => () => {} }
  }
  const event = repository.appendEvent({
    schemaVersion: 2,
    id: 'request',
    idempotencyKey: 'request',
    roomId: room.id,
    type: 'message',
    actor: { kind: 'agent', id: 'a' },
    intentHash: 'request',
    correlationId: 'request',
    body: 'private request',
    createdAt: '2026-10-31T00:00:00Z'
  }).event
  const delivery = (id: string, status: RoomV2Delivery['status'], previousAttemptId?: string) =>
    repository.putDelivery({
      schemaVersion: 2,
      id,
      roomId: room.id,
      eventId: event.id,
      agentId: 'b',
      attemptId: id,
      status,
      ...(previousAttemptId ? { previousAttemptId } : {}),
      updatedAt: '2026-10-31T00:00:00Z'
    })
  return {
    repository,
    room,
    deps,
    event,
    delivery,
    setProven: (value: boolean) => {
      proven = value
    }
  }
}

it('archives only a proven, settled pair and preserves its history', () => {
  const f = fixture()
  f.setProven(false)
  expect(retireLegacyDirectRooms(f.deps)).toEqual([])
  f.setProven(true)
  expect(retireLegacyDirectRooms(f.deps)).toEqual([f.room.id])
  expect(f.repository.getRoom(f.room.id)?.status).toBe('archived')
  expect(f.repository.getEventById(f.room.id, f.event.id)?.body).toBe('private request')
  expect(retireLegacyDirectRooms(f.deps)).toEqual([])
})

it.each(['held', 'unknown', 'working', 'accepted', 'pending'] as const)(
  'never archives while %s work remains',
  (status) => {
    const f = fixture()
    f.delivery('unsettled', status)
    f.delivery('later-completed', 'completed')
    expect(retireLegacyDirectRooms(f.deps)).toEqual([])
  }
)

it('accepts a completed owner-linked successor, never a newer unrelated completion', () => {
  const f = fixture()
  f.delivery('held', 'held')
  f.delivery('recovered', 'completed', 'held')
  expect(retireLegacyDirectRooms(f.deps)).toEqual([f.room.id])
})

it('keeps unresolved operator attention and unsupported fallback groups active', () => {
  const f = fixture()
  expect(retireLegacyDirectRooms({ ...f.deps, supported: () => false })).toEqual([])
  f.repository.putAttentionItem({
    schemaVersion: 2,
    id: 'attention',
    roomId: f.room.id,
    source: { kind: 'event', id: f.event.id },
    category: 'human_required',
    status: 'open',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  })
  expect(retireLegacyDirectRooms(f.deps)).toEqual([])
})
