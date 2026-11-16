import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomMessage } from '../../shared/room-types'
import { RoomV2LegacyImporter } from './room-v2-legacy-importer'
import { RoomV2Repository } from './room-v2-repository'

const NOW = '2026-08-29T10:00:00.000+08:00'

function room(id = 'room-1') {
  return {
    schemaVersion: 2 as const,
    id,
    idempotencyKey: `create-${id}`,
    kind: 'group' as const,
    title: `Room ${id}`,
    goal: 'Ship a verified slice',
    status: 'active' as const,
    defaultPolicy: 'mention_only' as const,
    createdBy: { kind: 'operator' as const, id: 'operator' },
    createdAt: NOW,
    updatedAt: NOW
  }
}

function event(index: number, roomId = 'room-1') {
  return {
    schemaVersion: 2 as const,
    id: `event-${index}`,
    roomId,
    idempotencyKey: `event-key-${index}`,
    type: 'message' as const,
    actor: { kind: 'operator' as const, id: 'operator' },
    correlationId: `correlation-${index}`,
    causationId: index > 1 ? `event-${index - 1}` : undefined,
    body: `message ${index}`,
    createdAt: NOW
  }
}

describe('RoomV2Repository', () => {
  it('keeps Room identity independent from workspace and supports one Agent in multiple Rooms', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room('room-a'))
      repository.createRoom(room('room-b'))
      repository.putMember({
        schemaVersion: 2,
        roomId: 'room-a',
        agentId: 'agent-1',
        role: 'member',
        status: 'active',
        joinedAt: NOW
      })
      repository.putMember({
        schemaVersion: 2,
        roomId: 'room-b',
        agentId: 'agent-1',
        role: 'moderator',
        status: 'active',
        joinedAt: NOW
      })

      expect(repository.listRooms()).toHaveLength(2)
      expect(repository.listMembers('room-a')).toMatchObject([{ agentId: 'agent-1' }])
      expect(repository.listMembers('room-b')).toMatchObject([
        { agentId: 'agent-1', role: 'moderator' }
      ])
    } finally {
      repository.close()
    }
  })

  it('assigns a monotonic per-Room sequence and serves incremental cursors', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room())
      expect(repository.appendEvent(event(1))).toMatchObject({
        replayed: false,
        event: { sequence: 1 }
      })
      expect(repository.appendEvent(event(2))).toMatchObject({
        replayed: false,
        event: { sequence: 2 }
      })
      repository.createRoom(room('room-2'))
      expect(repository.appendEvent(event(3, 'room-2')).event.sequence).toBe(1)

      expect(repository.listEvents('room-1', { afterSequence: 1, limit: 50 })).toMatchObject({
        events: [{ id: 'event-2', sequence: 2 }],
        nextAfterSequence: 2
      })
    } finally {
      repository.close()
    }
  })

  it('publishes committed events once and stops after unsubscribe', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room())
      const observed: string[] = []
      const unsubscribe = repository.subscribeRoomEvents('room-1', (entry) => {
        observed.push(entry.id)
      })
      repository.appendEvent(event(1))
      repository.appendEvent(event(1))
      unsubscribe()
      repository.appendEvent(event(2))
      expect(observed).toEqual(['event-1'])
    } finally {
      repository.close()
    }
  })

  it('publishes every Room event, including Rooms created after subscribing, to all-room listeners', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const observed: string[] = []
      const unsubscribe = repository.subscribeRoomEvents(null, (entry) => {
        observed.push(`${entry.roomId}:${entry.id}`)
      })
      repository.createRoomWithMembers({
        room: room('room-2'),
        members: [],
        events: [{ ...event(1, 'room-2'), causationId: undefined }]
      })
      repository.createRoom(room())
      repository.appendEvent(event(2))
      unsubscribe()
      repository.appendEvent(event(3))
      expect(observed).toEqual(['room-2:event-1', 'room-1:event-2'])
    } finally {
      repository.close()
    }
  })

  it('replays the same idempotent event and fails closed on identity reuse', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room())
      repository.appendEvent(event(1))
      expect(repository.appendEvent(event(1))).toMatchObject({ replayed: true })
      expect(() => repository.appendEvent({ ...event(2), idempotencyKey: 'event-key-1' })).toThrow(
        'room_event_idempotency_conflict'
      )
    } finally {
      repository.close()
    }
  })

  it('only advances read markers', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room())
      repository.appendEvents([event(1), event(2), event(3)])
      repository.markRead({
        schemaVersion: 2,
        roomId: 'room-1',
        reader: { kind: 'operator', id: 'operator' },
        sequence: 3,
        updatedAt: NOW
      })
      expect(() =>
        repository.markRead({
          schemaVersion: 2,
          roomId: 'room-1',
          reader: { kind: 'operator', id: 'operator' },
          sequence: 2,
          updatedAt: NOW
        })
      ).toThrow('room_read_marker_regression')
      expect(repository.getReadMarker('room-1', 'operator', 'operator')?.sequence).toBe(3)
    } finally {
      repository.close()
    }
  })

  it('persists deliveries, bindings, grants, snapshots and attention across a cold reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-v2-reopen-'))
    const databasePath = join(directory, 'room-v2.sqlite')
    try {
      const writer = new RoomV2Repository(databasePath)
      writer.createRoom(room())
      writer.putMember({
        schemaVersion: 2,
        roomId: 'room-1',
        agentId: 'agent-1',
        role: 'member',
        status: 'active',
        joinedAt: NOW
      })
      writer.appendEvent(event(1))
      writer.putDelivery({
        schemaVersion: 2,
        id: 'delivery-1',
        eventId: 'event-1',
        roomId: 'room-1',
        agentId: 'agent-1',
        attemptId: 'attempt-1',
        status: 'accepted',
        transport: 'native_session',
        wakeId: 'wake-1',
        updatedAt: NOW
      })
      writer.putConversationBinding({
        schemaVersion: 2,
        roomId: 'room-1',
        agentId: 'agent-1',
        provider: 'codex',
        sessionRef: 'opaque-provider-ref',
        status: 'active',
        capabilityEpoch: 1,
        lastDeliveredSequence: 1,
        updatedAt: NOW
      })
      writer.putDiscussionGrant({
        schemaVersion: 2,
        id: 'grant-1',
        roomId: 'room-1',
        agentIds: ['agent-1'],
        status: 'active',
        maxRounds: 2,
        maxMessages: 4,
        expiresAt: '2026-08-29T11:00:00.000+08:00',
        createdAt: NOW,
        updatedAt: NOW
      })
      writer.putContextSnapshot({
        schemaVersion: 2,
        id: 'snapshot-1',
        roomId: 'room-1',
        coveredThroughSequence: 1,
        summary: 'bounded summary',
        createdAt: NOW
      })
      writer.putAttentionItem({
        schemaVersion: 2,
        id: 'attention-1',
        roomId: 'room-1',
        source: { kind: 'delivery', id: 'delivery-1' },
        category: 'delivery_failed',
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW
      })
      writer.close()

      const reader = new RoomV2Repository(databasePath)
      expect(reader.listDeliveries('event-1')).toHaveLength(1)
      expect(reader.getConversationBinding('room-1', 'agent-1')).toMatchObject({
        sessionRef: 'opaque-provider-ref'
      })
      expect(reader.listDiscussionGrants('room-1')).toHaveLength(1)
      expect(reader.getLatestContextSnapshot('room-1')).toMatchObject({ id: 'snapshot-1' })
      expect(reader.listAttentionItems('room-1')).toHaveLength(1)
      reader.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('imports a legacy snapshot once without creating executions or mutating the source', () => {
    const repository = new RoomV2Repository(':memory:')
    const importer = new RoomV2LegacyImporter(repository)
    const messages = [legacyMessage('legacy-message-1')]
    const agents = [legacyAgent('agent-1')]
    const sourceCopy = structuredClone({ messages, agents })
    try {
      const first = importer.import({ messages, agents, importedAt: NOW })
      const second = importer.import({ messages, agents, importedAt: NOW })
      expect(first).toMatchObject({
        replayed: false,
        roomCount: 1,
        eventCount: 1,
        deliveryCount: 1
      })
      expect(second).toEqual({ ...first, replayed: true })
      expect({ messages, agents }).toEqual(sourceCopy)
      expect(repository.listRooms()).toHaveLength(1)
      expect(repository.getStats()).toMatchObject({ events: 1, deliveries: 1, bindings: 0 })
    } finally {
      repository.close()
    }
  })

  it('imports a growing legacy snapshot incrementally without duplicating prior facts', () => {
    const repository = new RoomV2Repository(':memory:')
    const importer = new RoomV2LegacyImporter(repository)
    try {
      importer.import({
        messages: [legacyMessage('legacy-message-1')],
        agents: [legacyAgent('agent-1')],
        importedAt: NOW
      })
      const second = importer.import({
        messages: [legacyMessage('legacy-message-1'), legacyMessage('legacy-message-2')],
        agents: [legacyAgent('agent-1')],
        importedAt: '2026-08-29T10:05:00.000+08:00'
      })
      expect(second).toMatchObject({ replayed: false, eventCount: 2 })
      expect(repository.getStats()).toMatchObject({ rooms: 1, members: 1, events: 2, imports: 2 })
    } finally {
      repository.close()
    }
  })

  it('deduplicates byte-equivalent legacy source rows before receipt counts', () => {
    const repository = new RoomV2Repository(':memory:')
    const importer = new RoomV2LegacyImporter(repository)
    try {
      const message = legacyMessage('legacy-message-1')
      const receipt = importer.import({
        messages: [message, structuredClone(message)],
        agents: [],
        importedAt: NOW
      })
      expect(receipt).toMatchObject({ eventCount: 1, deliveryCount: 1 })
      expect(repository.getStats()).toMatchObject({ events: 1, deliveries: 1 })
    } finally {
      repository.close()
    }
  })

  it('rolls back the whole legacy import when a conflicting source identity is detected', () => {
    const repository = new RoomV2Repository(':memory:')
    const importer = new RoomV2LegacyImporter(repository)
    const messages = [legacyMessage('same-id'), { ...legacyMessage('same-id'), body: 'conflict' }]
    try {
      expect(() => importer.import({ messages, agents: [], importedAt: NOW })).toThrow(
        'room_legacy_source_identity_conflict'
      )
      expect(repository.getStats()).toMatchObject({
        rooms: 0,
        events: 0,
        deliveries: 0,
        imports: 0
      })
    } finally {
      repository.close()
    }
  })

  it('uses the indexed sequence cursor for 100k events within a bounded local budget', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom(room())
      const drafts = Array.from({ length: 100_000 }, (_, index) => event(index + 1))
      repository.appendEvents(drafts)
      const startedAt = performance.now()
      const page = repository.listEvents('room-1', { afterSequence: 99_950, limit: 50 })
      const elapsedMs = performance.now() - startedAt

      expect(page.events).toHaveLength(50)
      expect(page.events[0]?.sequence).toBe(99_951)
      expect(page.events[49]?.sequence).toBe(100_000)
      expect(repository.explainEventCursorQuery()).toContain('room_events')
      expect(repository.explainEventCursorQuery()).toMatch(/INDEX|PRIMARY KEY/i)
      expect(elapsedMs).toBeLessThan(500)
    } finally {
      repository.close()
    }
  }, 30_000)
})

function legacyAgent(id: string): ManagedAgentInstance {
  return {
    id,
    system: 'hermes',
    displayName: 'Hermes Agent',
    workspaceId: 'workspace-1',
    workspacePath: '/tmp/workspace-1',
    createdAt: NOW,
    lastOpenedAt: NOW,
    tabId: null
  }
}

function legacyMessage(id: string): RoomMessage {
  return {
    schemaVersion: 1,
    id,
    idempotencyKey: `legacy-${id}`,
    correlationId: `correlation-${id}`,
    roomId: 'room:workspace-1',
    workspaceId: 'workspace-1',
    sender: 'operator',
    body: 'legacy body',
    recipientAgentIds: ['agent-1'],
    deliveries: [
      {
        recipientAgentId: 'agent-1',
        status: 'delivered',
        transport: 'native_session',
        updatedAt: NOW
      }
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}
