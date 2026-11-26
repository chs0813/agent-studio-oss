import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import { RoomV2ProductService } from './room-v2-product-service'
import { RoomV2Repository } from './room-v2-repository'

const createdDirectories: string[] = []
const NOW = '2026-08-29T12:00:00.000+08:00'

afterEach(() => {
  for (const directory of createdDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('RoomV2ProductService', () => {
  it('projects durable attention items through the Room snapshot', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const service = createService(repository)
      const room = service.createRoom({
        title: 'Attention',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'attention-room'
      })
      const item = {
        schemaVersion: 2,
        id: 'attention-1',
        roomId: room.room.id,
        source: { kind: 'event', id: service.listEvents({ roomId: room.room.id }).events[0]!.id },
        category: 'human_required',
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW
      }
      repository.putAttentionItem(item)
      expect(service.getRoom(room.room.id).attentionItems).toEqual([item])
    } finally {
      repository.close()
    }
  })
  /**
   * The read-through is the whole point of the feature, so it gets its own case rather than being
   * inferred from the merge unit's tests: this one proves the projected item actually reaches a
   * caller that asked for a room snapshot, which is what the Room panel renders.
   */
  it('projects a native workflow gate into the room snapshot without storing it', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const durableOnly = createService(repository)
      const room = durableOnly.createRoom({
        title: 'Workflow attention',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'workflow-attention-room'
      })
      const projected: RoomV2AttentionItem = {
        schemaVersion: 2,
        id: 'attention-workflow-workflow-run-1',
        roomId: room.room.id,
        source: { kind: 'workflow', id: 'workflow-run-1' },
        category: 'approval_required',
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW
      }
      const seenRoomIds: string[] = []
      const service = createServiceWithWorkflow(repository, (roomId) => {
        seenRoomIds.push(roomId)
        return roomId === room.room.id ? [projected] : []
      })

      const snapshot = service.getRoom(room.room.id)

      // Why the room id is asserted as well as the item: the projection is asked for a specific
      // room, and answering with every room's items would surface attention nobody can act on.
      expect(seenRoomIds).toEqual([room.room.id])
      expect(snapshot.attentionItems).toContainEqual(projected)
      // Why this second read matters: the projection is recomputed on every read, so a second
      // read must still see it — proving it comes from the authority each time rather than from
      // a row that happened to be written once.
      expect(service.getRoom(room.room.id).attentionItems).toContainEqual(projected)
      // Why the store is checked last: nothing may be persisted, or a run's gate would end up with
      // a second terminal that outlives the decision.
      expect(repository.listAttentionItems(room.room.id)).toEqual([])
    } finally {
      repository.close()
    }
  })

  it('exposes no workflow attention when the host composed no workflow boundary', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const service = createService(repository)
      const room = service.createRoom({
        title: 'No workflow',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'no-workflow-room'
      })

      expect(service.getRoom(room.room.id).attentionItems).toEqual([])
    } finally {
      repository.close()
    }
  })

  it('rejects duplicate intent collisions and replays the original copy after source changes', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const service = createService(repository)
      const a = service.createRoom({
        title: 'A',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'a'
      })
      const request = { roomId: a.room.id, title: 'Copy A', idempotencyKey: 'copy' }
      const copy = service.duplicateRoom(request)
      service.setMember({
        roomId: a.room.id,
        agentId: 'agent-hermes',
        present: true,
        idempotencyKey: 'add-hermes'
      })
      expect(service.duplicateRoom(request)).toEqual(copy)
      expect(() => service.duplicateRoom({ ...request, title: 'Wrong' })).toThrow(
        'room_event_idempotency_conflict'
      )
      expect(() => service.duplicateRoom({ ...request, roomId: copy.room.id })).toThrow(
        'room_event_idempotency_conflict'
      )
      expect(() => service.duplicateRoom({ ...request, idempotencyKey: 'a' })).toThrow(
        'room_event_idempotency_conflict'
      )
    } finally {
      repository.close()
    }
  })

  it('does not turn committed writes into failures when a subscriber throws or rejects', async () => {
    const repository = new RoomV2Repository(':memory:')
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const service = createService(repository)
      const a = service.createRoom({
        title: 'A',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'a'
      })
      repository.subscribeRoomEvents(a.room.id, () => {
        throw new Error('sensitive subscriber failure')
      })
      repository.subscribeRoomEvents(a.room.id, async () => {
        throw new Error('async sensitive failure')
      })
      const observed = vi.fn()
      repository.subscribeRoomEvents(a.room.id, observed)
      expect(() =>
        service.appendOperatorMessage({
          roomId: a.room.id,
          body: 'Committed',
          idempotencyKey: 'send'
        })
      ).not.toThrow()
      expect(() =>
        service.updateRoom({ roomId: a.room.id, title: 'B', idempotencyKey: 'rename' })
      ).not.toThrow()
      expect(() =>
        service.setMember({
          roomId: a.room.id,
          agentId: 'agent-hermes',
          present: true,
          idempotencyKey: 'add'
        })
      ).not.toThrow()
      await Promise.resolve()
      expect(observed).toHaveBeenCalledTimes(3)
      expect(service.listEvents({ roomId: a.room.id }).events).toHaveLength(5)
      expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive')
    } finally {
      repository.close()
      log.mockRestore()
    }
  })

  it('requires idempotency keys for every public mutation', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      const service = createService(repository)
      const a = service.createRoom({
        title: 'A',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'a'
      })
      expect(() => service.updateRoom({ roomId: a.room.id, title: 'B' })).toThrow()
      expect(() =>
        service.setMember({ roomId: a.room.id, agentId: 'agent-hermes', present: true })
      ).toThrow()
      expect(service.listEvents({ roomId: a.room.id }).events).toHaveLength(2)
    } finally {
      repository.close()
    }
  })
  it('creates two durable Rooms that can share one Agent without sharing identity', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-v2-product-'))
    createdDirectories.push(directory)
    const databasePath = join(directory, 'room-v2.sqlite')
    const firstRepository = new RoomV2Repository(databasePath)
    const firstService = createService(firstRepository)

    const roomA = firstService.createRoom({
      title: 'Room A',
      goal: 'A goal',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-codex'],
      idempotencyKey: 'create-room-a'
    })
    const roomB = firstService.createRoom({
      title: 'Room B',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-codex', 'agent-hermes'],
      idempotencyKey: 'create-room-b'
    })

    expect(roomA.room.id).not.toBe(roomB.room.id)
    expect(roomA.members.map((member) => member.agentId)).toEqual(['agent-codex'])
    expect(roomB.members.map((member) => member.agentId)).toEqual(['agent-codex', 'agent-hermes'])
    firstRepository.close()

    const reopenedRepository = new RoomV2Repository(databasePath)
    const reopenedService = createService(reopenedRepository)
    expect(reopenedService.listRooms({ readerId: 'studio:local-user' })).toEqual([
      expect.objectContaining({
        room: expect.objectContaining({ title: 'Room B' }),
        memberCount: 2
      }),
      expect.objectContaining({
        room: expect.objectContaining({ title: 'Room A' }),
        memberCount: 1
      })
    ])
    reopenedRepository.close()
  })

  it('renames, archives and duplicates a Room without copying its event history', () => {
    const repository = new RoomV2Repository(':memory:')
    const service = createService(repository)
    const created = service.createRoom({
      title: 'Original',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-codex'],
      idempotencyKey: 'create-original'
    })
    service.appendOperatorMessage({
      roomId: created.room.id,
      body: 'Original history',
      idempotencyKey: 'original-message'
    })

    const renamed = service.updateRoom({
      roomId: created.room.id,
      title: 'Renamed',
      idempotencyKey: 'rename-original'
    })
    expect(renamed.room.title).toBe('Renamed')
    const duplicate = service.duplicateRoom({
      roomId: created.room.id,
      title: 'Copy',
      idempotencyKey: 'duplicate-original'
    })
    expect(duplicate.members.map((member) => member.agentId)).toEqual(['agent-codex'])
    expect(service.listEvents({ roomId: duplicate.room.id, limit: 100 }).events).toHaveLength(2)
    expect(
      service
        .listEvents({ roomId: duplicate.room.id, limit: 100 })
        .events.some((event) => event.body === 'Original history')
    ).toBe(false)

    service.updateRoom({
      roomId: created.room.id,
      status: 'archived',
      idempotencyKey: 'archive-original'
    })
    expect(service.listRooms({ readerId: 'studio:local-user' })).toHaveLength(1)
    expect(
      service.listRooms({ readerId: 'studio:local-user', includeArchived: true })
    ).toHaveLength(2)
    repository.close()
  })

  it('supports incremental event loading and monotonic unread markers', () => {
    const repository = new RoomV2Repository(':memory:')
    const service = createService(repository)
    const created = service.createRoom({
      title: 'Timeline',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-codex'],
      idempotencyKey: 'create-timeline'
    })
    const initial = service.listEvents({ roomId: created.room.id, limit: 100 })
    const cursor = initial.nextAfterSequence ?? 0
    // Membership and creation markers are records the group does not need to read.
    expect(service.listRooms({ readerId: 'studio:local-user' })[0]?.unreadCount).toBe(0)
    service.appendOperatorMessage({
      roomId: created.room.id,
      body: 'Incremental message',
      idempotencyKey: 'incremental-message'
    })
    const incremental = service.listEvents({
      roomId: created.room.id,
      afterSequence: cursor,
      limit: 100
    })
    expect(incremental.events).toEqual([
      expect.objectContaining({ body: 'Incremental message', sequence: cursor + 1 })
    ])

    service.markRead({
      roomId: created.room.id,
      sequence: incremental.events[0]!.sequence
    })
    expect(service.listRooms({ readerId: 'studio:local-user' })[0]).toMatchObject({
      unreadCount: 0,
      readSequence: incremental.events[0]!.sequence,
      latestSequence: incremental.events[0]!.sequence
    })
    expect(() =>
      service.markRead({
        roomId: created.room.id,
        sequence: 0
      })
    ).toThrow('room_read_marker_regression')
    repository.close()
  })

  it('replays product mutations once and rejects reuse of an idempotency key for another intent', () => {
    const repository = new RoomV2Repository(':memory:')
    const service = createService(repository)
    const created = service.createRoom({
      title: 'Idempotent',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-codex'],
      idempotencyKey: 'create-idempotent'
    })

    const firstMessage = service.appendOperatorMessage({
      roomId: created.room.id,
      body: 'Only once',
      idempotencyKey: 'message-once'
    })
    const replayedMessage = service.appendOperatorMessage({
      roomId: created.room.id,
      body: 'Only once',
      idempotencyKey: 'message-once'
    })
    expect(replayedMessage).toEqual(firstMessage)
    expect(
      service
        .listEvents({ roomId: created.room.id, limit: 100 })
        .events.filter((event) => event.body === 'Only once')
    ).toHaveLength(1)
    expect(() =>
      service.appendOperatorMessage({
        roomId: created.room.id,
        body: 'Different intent',
        idempotencyKey: 'message-once'
      })
    ).toThrow('room_event_idempotency_conflict')

    const firstUpdate = service.updateRoom({
      roomId: created.room.id,
      title: 'Updated once',
      idempotencyKey: 'update-once'
    })
    const replayedUpdate = service.updateRoom({
      roomId: created.room.id,
      title: 'Updated once',
      idempotencyKey: 'update-once'
    })
    expect(replayedUpdate).toEqual(firstUpdate)
    expect(() =>
      service.updateRoom({
        roomId: created.room.id,
        title: 'Different update',
        idempotencyKey: 'update-once'
      })
    ).toThrow('room_event_idempotency_conflict')

    const firstMembership = service.setMember({
      roomId: created.room.id,
      agentId: 'agent-hermes',
      present: true,
      idempotencyKey: 'member-once'
    })
    const replayedMembership = service.setMember({
      roomId: created.room.id,
      agentId: 'agent-hermes',
      present: true,
      idempotencyKey: 'member-once'
    })
    expect(replayedMembership).toEqual(firstMembership)
    expect(() =>
      service.setMember({
        roomId: created.room.id,
        agentId: 'agent-hermes',
        present: false,
        idempotencyKey: 'member-once'
      })
    ).toThrow('room_event_idempotency_conflict')
    repository.close()
  })

  it('rejects unknown members before creating any partial Room state', () => {
    const repository = new RoomV2Repository(':memory:')
    const service = createService(repository)
    expect(() =>
      service.createRoom({
        title: 'Invalid',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-missing'],
        idempotencyKey: 'create-invalid'
      })
    ).toThrow('room_member_agent_not_found')
    expect(repository.listRooms()).toEqual([])
    repository.close()
  })
})

function createService(repository: RoomV2Repository): RoomV2ProductService {
  let nextId = 0
  return new RoomV2ProductService(repository, {
    listAgents: () => agents(),
    now: () => new Date(NOW),
    createId: (prefix) => `${prefix}-${++nextId}`
  })
}

function createServiceWithWorkflow(
  repository: RoomV2Repository,
  listWorkflowAttention: (roomId: string) => readonly RoomV2AttentionItem[]
): RoomV2ProductService {
  let nextId = 0
  return new RoomV2ProductService(repository, {
    listAgents: () => agents(),
    now: () => new Date(NOW),
    createId: (prefix) => `${prefix}-${++nextId}`,
    listWorkflowAttention
  })
}

function agents(): ManagedAgentInstance[] {
  return [
    {
      id: 'agent-codex',
      system: 'codex',
      displayName: 'Codex',
      workspaceId: 'workspace-codex',
      workspacePath: '/tmp/codex',
      createdAt: NOW,
      lastOpenedAt: NOW,
      tabId: 'tab-codex'
    },
    {
      id: 'agent-hermes',
      system: 'hermes',
      displayName: 'Hermes',
      workspaceId: 'workspace-hermes',
      workspacePath: '/tmp/hermes',
      createdAt: NOW,
      lastOpenedAt: NOW,
      tabId: 'tab-hermes'
    }
  ]
}
