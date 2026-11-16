import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2ProductService } from './room-v2-product-service'
import { RoomV2Repository } from './room-v2-repository'
import { RoomV2OperatorGrants } from './room-v2-operator-grants'

const NOW = new Date('2026-09-12T10:00:00.000Z')

describe('Room operator grants', () => {
  let rooms: RoomV2Repository
  let kernel: CollaborationKernelRepository
  let roomId: string
  let grants: RoomV2OperatorGrants

  beforeEach(() => {
    rooms = new RoomV2Repository(':memory:')
    kernel = new CollaborationKernelRepository(':memory:')
    let nextId = 0
    const product = new RoomV2ProductService(rooms, {
      now: () => NOW,
      createId: (prefix) => `${prefix}-${++nextId}`,
      listAgents: () =>
        [
          {
            id: 'agent-a',
            system: 'codex',
            displayName: 'A',
            workspaceId: 'workspace-a',
            workspacePath: '/tmp/a',
            createdAt: NOW.toISOString(),
            lastOpenedAt: NOW.toISOString(),
            tabId: 'tab-a'
          }
        ] as never
    })
    roomId = product.createRoom({
      title: 'Granted room',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['agent-a'],
      idempotencyKey: 'create-room'
    }).room.id
    grants = new RoomV2OperatorGrants(rooms, kernel, () => NOW)
  })

  afterEach(() => {
    rooms.close()
    kernel.close()
  })

  it('issues one bounded Room grant from the local operator and replays the same intent', () => {
    const request = {
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 3,
      idempotencyKey: 'allow-agent-a'
    }
    const issued = grants.issue(request)
    expect(grants.issue(request)).toEqual(issued)
    expect(grants.list(roomId)).toEqual([issued])
    expect(issued).toMatchObject({
      subjectAgentId: 'agent-a',
      issuedBy: 'studio:local-user',
      maxRoundTrips: 3,
      remainingRoundTrips: 3,
      status: 'active'
    })
    for (const action of ['room.post', 'room.wake'] as const) {
      expect(
        kernel.authorizeGrant({
          grantId: issued.grantId,
          subjectAgentId: 'agent-a',
          scope: { kind: 'room', id: roomId },
          action,
          at: NOW.toISOString()
        })
      ).toEqual({ allowed: true, reason: null })
    }
    expect(() => grants.issue({ ...request, maxRoundTrips: 4 })).toThrow(
      'room_operator_grant_idempotency_conflict'
    )
  })

  it('rejects inactive members and revokes without resurrecting a terminal grant', () => {
    const issued = grants.issue({
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 1,
      idempotencyKey: 'first-grant'
    })
    const revoked = grants.revoke({ roomId, grantId: issued.grantId })
    expect(grants.revoke({ roomId, grantId: issued.grantId })).toEqual(revoked)
    expect(grants.list(roomId)).toEqual([])
    expect(
      grants.issue({
        roomId,
        agentId: 'agent-a',
        maxRoundTrips: 1,
        idempotencyKey: 'first-grant'
      })
    ).toMatchObject({ status: 'revoked' })

    const member = rooms.listMembers(roomId)[0]
    rooms.putMember({ ...member, status: 'left', leftAt: NOW.toISOString() })
    expect(() =>
      grants.issue({
        roomId,
        agentId: 'agent-a',
        maxRoundTrips: 1,
        idempotencyKey: 'inactive-grant'
      })
    ).toThrow('room_operator_grant_member_inactive')
  })

  it('replaces prior authority and revokes the active grant before membership changes', () => {
    const first = grants.issue({
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 1,
      idempotencyKey: 'grant-one'
    })
    const second = grants.issue({
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 2,
      idempotencyKey: 'grant-two'
    })
    expect(kernel.getGrant(first.grantId)?.status).toBe('revoked')
    expect(grants.list(roomId)).toEqual([second])
    grants.revokeForMember(roomId, 'agent-a')
    expect(grants.list(roomId)).toEqual([])
  })

  it('lets every member ask the others while the Room allows discussion, and only then', () => {
    let nextId = 100
    const product = new RoomV2ProductService(rooms, {
      now: () => NOW,
      createId: (prefix) => `${prefix}-${++nextId}`,
      listAgents: () => []
    })
    const update = (defaultPolicy: 'mention_only' | 'bounded_discussion', key: string) => {
      const previous = rooms.getRoom(roomId)!.defaultPolicy
      product.updateRoom({ roomId, defaultPolicy, idempotencyKey: key })
      grants.syncDiscussion(roomId, previous)
    }
    grants.syncDiscussion(roomId)
    expect(grants.list(roomId)).toEqual([])
    update('bounded_discussion', 'discuss-on')
    const [granted] = grants.list(roomId)
    expect(granted).toMatchObject({
      subjectAgentId: 'agent-a',
      status: 'active',
      maxRoundTrips: 10
    })
    // Re-syncing keeps the member's current authority instead of resetting its budget.
    grants.syncDiscussion(roomId)
    expect(grants.list(roomId)).toEqual([granted])
    update('mention_only', 'discuss-off')
    expect(grants.list(roomId).filter((grant) => grant.status === 'active')).toEqual([])
  })

  it('renews a discussion allowance when the operator writes, but not a fixed operator grant', () => {
    let nextId = 200
    const product = new RoomV2ProductService(rooms, {
      now: () => NOW,
      createId: (prefix) => `${prefix}-${++nextId}`,
      listAgents: () => []
    })
    product.updateRoom({ roomId, defaultPolicy: 'bounded_discussion', idempotencyKey: 'discuss' })
    grants.syncDiscussion(roomId, 'mention_only')
    const [discussion] = grants.list(roomId)
    const append = (kind: 'operator' | 'agent', key: string, grantId?: string) => {
      rooms.appendEvent({
        schemaVersion: 2,
        id: key,
        idempotencyKey: key,
        roomId,
        type: 'message',
        actor: { kind, id: kind === 'operator' ? 'studio:local-user' : 'agent-a' },
        body: key,
        intentHash: `sha256:${key}`,
        correlationId: key,
        createdAt: NOW.toISOString(),
        ...(grantId
          ? {
              subjectAgentId: 'agent-b',
              agentExchange: {
                phase: 'request',
                requestId: key,
                grantId,
                grantVersion: 'v1',
                requesterId: 'agent-a',
                requesterEpoch: 0,
                responderId: 'agent-b',
                responderEpoch: 0
              }
            }
          : {})
      })
    }
    append('agent', 'ask-1', discussion!.grantId)
    append('agent', 'ask-2', discussion!.grantId)
    expect(grants.list(roomId)[0]?.remainingRoundTrips).toBe(8)
    append('operator', 'operator-speaks')
    expect(grants.list(roomId)[0]?.remainingRoundTrips).toBe(10)

    const fixed = grants.issue({
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 3,
      idempotencyKey: 'fixed'
    })
    append('agent', 'ask-3', fixed.grantId)
    append('operator', 'operator-again')
    expect(grants.list(roomId).find((grant) => grant.grantId === fixed.grantId)).toMatchObject({
      remainingRoundTrips: 2
    })
  })

  it('keeps a wider operator grant when the Room turns discussion on and off', () => {
    const review = grants.issue({
      roomId,
      agentId: 'agent-a',
      maxRoundTrips: 2,
      idempotencyKey: 'review',
      purpose: 'review_coordination'
    })
    grants.syncDiscussion(roomId, 'bounded_discussion')
    expect(grants.list(roomId)).toEqual([review])
  })

  it('preserves issued and revoked authority across cold database reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-operator-grant-'))
    let fileRooms: RoomV2Repository | null = new RoomV2Repository(join(directory, 'room.sqlite'))
    let fileKernel: CollaborationKernelRepository | null = new CollaborationKernelRepository(
      join(directory, 'kernel.sqlite')
    )
    try {
      let nextId = 0
      const product = new RoomV2ProductService(fileRooms, {
        now: () => NOW,
        createId: (prefix) => `${prefix}-${++nextId}`,
        listAgents: () =>
          [
            {
              id: 'agent-a',
              system: 'codex',
              displayName: 'A',
              workspaceId: 'workspace-a',
              workspacePath: '/tmp/a',
              createdAt: NOW.toISOString(),
              lastOpenedAt: NOW.toISOString(),
              tabId: 'tab-a'
            }
          ] as never
      })
      const persistedRoomId = product.createRoom({
        title: 'Persistent grant',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-a'],
        idempotencyKey: 'create-persistent-room'
      }).room.id
      const issued = new RoomV2OperatorGrants(fileRooms, fileKernel, () => NOW).issue({
        roomId: persistedRoomId,
        agentId: 'agent-a',
        maxRoundTrips: 1,
        idempotencyKey: 'persistent-grant'
      })
      fileRooms.close()
      fileKernel.close()
      fileRooms = new RoomV2Repository(join(directory, 'room.sqlite'))
      fileKernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
      const reopened = new RoomV2OperatorGrants(fileRooms, fileKernel, () => NOW)
      expect(reopened.list(persistedRoomId)).toEqual([issued])
      reopened.revoke({ roomId: persistedRoomId, grantId: issued.grantId })
      fileRooms.close()
      fileKernel.close()
      fileRooms = new RoomV2Repository(join(directory, 'room.sqlite'))
      fileKernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
      expect(new RoomV2OperatorGrants(fileRooms, fileKernel).list(persistedRoomId)).toEqual([])
    } finally {
      fileRooms?.close()
      fileKernel?.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('authorizes workflow dispatch only when the operator asks for review coordination', () => {
    const request = { roomId, agentId: 'agent-a', maxRoundTrips: 3, idempotencyKey: 'plain' }
    grants.issue(request)
    const roomOnly = kernel.listGrants({ kind: 'room', id: roomId }, 'agent-a')[0]!
    expect(roomOnly.actions).toEqual(['room.post', 'room.wake'])

    grants.issue({ ...request, idempotencyKey: 'review', purpose: 'review_coordination' })
    const review = kernel
      .listGrants({ kind: 'room', id: roomId }, 'agent-a')
      .find((grant) => grant.status === 'active')!
    expect([...review.actions].sort()).toEqual(
      ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance'].sort()
    )

    const allowed = (
      grantId: string,
      action: Parameters<typeof kernel.authorizeGrant>[0]['action']
    ) =>
      kernel.authorizeGrant({
        grantId,
        subjectAgentId: 'agent-a',
        scope: { kind: 'room', id: roomId },
        action,
        at: NOW.toISOString()
      }).allowed
    // Exactly the pair the review dispatch tool checks; the plain grant must not satisfy it.
    expect(allowed(review.grantId, 'task.dispatch')).toBe(true)
    expect(allowed(review.grantId, 'workflow.advance')).toBe(true)
    expect(allowed(review.grantId, 'room.post')).toBe(true)

    // Same idempotency key under a different purpose must conflict, not silently narrow.
    expect(() => grants.issue({ ...request, purpose: 'review_coordination' })).toThrow(
      'room_operator_grant_idempotency_conflict'
    )
  })
})
