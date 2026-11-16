import { readRoomProductSnapshot } from './room-v2-product-snapshot'
import type { RoomV2ProductDependencies } from './room-v2-product-dependencies'
import {
  RoomV2AppendMessageRequestSchema,
  RoomV2CreateRequestSchema,
  RoomV2DuplicateRequestSchema,
  RoomV2EventListRequestSchema,
  RoomV2MarkReadRequestSchema,
  RoomV2MemberMutationRequestSchema,
  RoomV2UpdateRequestSchema,
  type RoomV2CreateRequest,
  type RoomV2Overview,
  type RoomV2Snapshot
} from '../../shared/room-v2-api-types'
import type { RoomV2, RoomV2EventDraft, RoomV2Member } from '../../shared/room-v2-types'
import { systemEvent, memberEvent } from './room-product-events'
import { operatorMessageEvent } from './room-product-messages'
import type { RoomV2Repository } from './room-v2-repository'
import { resolveRoomMemberAgents } from './room-v2-member-agents'
import {
  fingerprintIntent,
  findMatchingReplay,
  requireMatchingReplay
} from './room-v2-intent-replay'

import { ROOM_LOCAL_OPERATOR_ID as LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import { discussionRecipients, mergeRoomUpdate } from './room-v2-room-settings'
import { withConversationSessions } from './room-v2-room-overview'

/** Product semantics over Room v2 facts. This layer never dispatches or wakes an Agent. */
export class RoomV2ProductService {
  private readonly now: () => Date
  private readonly createId: (prefix: string) => string

  constructor(
    private readonly repository: RoomV2Repository,
    private readonly dependencies: RoomV2ProductDependencies
  ) {
    this.now = dependencies.now ?? (() => new Date())
    this.createId = dependencies.createId ?? ((prefix) => `${prefix}-${crypto.randomUUID()}`)
  }

  listRooms(input: {
    readerId: string
    includeArchived?: boolean
    query?: string
  }): RoomV2Overview[] {
    const query = input.query?.trim().toLocaleLowerCase()
    return this.repository
      .listRoomOverviews(input.readerId, input.includeArchived)
      .filter(
        ({ room }) =>
          !query ||
          room.title.toLocaleLowerCase().includes(query) ||
          room.goal?.toLocaleLowerCase().includes(query)
      )
      .map((overview) => withConversationSessions(this.repository, overview))
  }

  getRoom(roomId: string): RoomV2Snapshot {
    return readRoomProductSnapshot(this.repository, this.dependencies, this.requireRoom(roomId))
  }

  createRoom(input: unknown): RoomV2Snapshot {
    const request = RoomV2CreateRequestSchema.parse(input)
    const intentHash = fingerprintIntent('room.create', request)
    return this.createRoomWithIntent(request, intentHash)
  }

  private createRoomWithIntent(request: RoomV2CreateRequest, intentHash: string): RoomV2Snapshot {
    const replay = this.repository.getRoomByIdempotencyKey(request.idempotencyKey)
    if (replay) {
      requireMatchingReplay(this.repository, replay.id, request.idempotencyKey, intentHash)
      return this.getRoom(replay.id)
    }
    const agents = resolveRoomMemberAgents(this.dependencies.listAgents, request.memberAgentIds)
    const now = this.now().toISOString()
    const roomId = this.createId('room')
    const room: RoomV2 = {
      schemaVersion: 2,
      id: roomId,
      idempotencyKey: request.idempotencyKey,
      kind: 'group',
      title: request.title,
      ...(request.goal ? { goal: request.goal } : {}),
      status: 'active',
      defaultPolicy: request.defaultPolicy,
      ...(request.mode ? { mode: request.mode } : {}),
      createdBy: { kind: 'operator', id: LOCAL_OPERATOR_ID },
      createdAt: now,
      updatedAt: now
    }
    const members = agents.map<RoomV2Member>((agent) => ({
      schemaVersion: 2,
      roomId,
      agentId: agent.id,
      role: 'member',
      status: 'active',
      joinedAt: now
    }))
    const correlationId = this.createId('room-correlation')
    const events: RoomV2EventDraft[] = [
      systemEvent(
        this.createId,
        roomId,
        correlationId,
        'room.created',
        now,
        request.idempotencyKey,
        intentHash
      ),
      ...members.map((member) =>
        memberEvent(this.createId, roomId, member.agentId, 'member_added', correlationId, now)
      )
    ]
    this.repository.createRoomWithMembers({
      room,
      members,
      events,
      contextPolicy: {
        confidentiality: request.confidentiality ?? 'unclassified',
        itemSessions: false,
        updatedAt: now
      }
    })
    return { room, members, attentionItems: [], memberActivity: [] }
  }

  updateRoom(input: unknown): RoomV2Snapshot {
    const request = RoomV2UpdateRequestSchema.parse(input)
    const intentHash = fingerprintIntent('room.update', request)
    if (request.idempotencyKey) {
      const replay = findMatchingReplay(
        this.repository,
        request.roomId,
        request.idempotencyKey,
        intentHash
      )
      if (replay) {
        return this.getRoom(request.roomId)
      }
    }
    const existing = this.requireRoom(request.roomId)
    const now = this.now().toISOString()
    const updated = mergeRoomUpdate(existing, request, now)
    const event = systemEvent(
      this.createId,
      updated.id,
      this.createId('room-correlation'),
      updated.status === 'archived' ? 'room.archived' : 'room.updated',
      now,
      request.idempotencyKey,
      intentHash
    )
    this.repository.updateRoomWithEvent(
      updated,
      event,
      request.briefSummary === undefined
        ? undefined
        : () => {
            this.repository.briefs.publish(
              updated.id,
              { kind: 'operator', id: LOCAL_OPERATOR_ID },
              request.briefSummary ?? '',
              request.briefParentId ?? null
            )
          }
    )
    return this.getRoom(updated.id)
  }

  duplicateRoom(input: unknown): RoomV2Snapshot {
    const request = RoomV2DuplicateRequestSchema.parse(input)
    // Bind retries to the request, not the mutable source membership snapshot.
    const intentHash = fingerprintIntent('room.duplicate', request)
    const replay = this.repository.getRoomByIdempotencyKey(request.idempotencyKey)
    if (replay) {
      requireMatchingReplay(this.repository, replay.id, request.idempotencyKey, intentHash)
      return this.getRoom(replay.id)
    }
    const source = this.getRoom(request.roomId)
    return this.createRoomWithIntent(
      RoomV2CreateRequestSchema.parse({
        title: request.title,
        ...(source.room.goal ? { goal: source.room.goal } : {}),
        defaultPolicy: source.room.defaultPolicy,
        ...(source.room.mode ? { mode: source.room.mode } : {}),
        memberAgentIds: source.members
          .filter((member) => member.status === 'active')
          .map((member) => member.agentId),
        idempotencyKey: request.idempotencyKey
      } satisfies RoomV2CreateRequest),
      intentHash
    )
  }

  setMember(input: unknown): RoomV2Snapshot {
    const request = RoomV2MemberMutationRequestSchema.parse(input)
    const intentHash = fingerprintIntent('room.member.set', request)
    if (request.idempotencyKey) {
      const replay = findMatchingReplay(
        this.repository,
        request.roomId,
        request.idempotencyKey,
        intentHash
      )
      if (replay) {
        return this.getRoom(request.roomId)
      }
    }
    this.requireRoom(request.roomId)
    resolveRoomMemberAgents(this.dependencies.listAgents, [request.agentId])
    const existing = this.repository
      .listMembers(request.roomId)
      .find((member) => member.agentId === request.agentId)
    if (!request.present && !existing) {
      throw new Error('room_member_not_found')
    }
    const now = this.now().toISOString()
    const member: RoomV2Member = request.present
      ? {
          schemaVersion: 2,
          roomId: request.roomId,
          agentId: request.agentId,
          role: request.role ?? existing?.role ?? 'member',
          status: 'active',
          joinedAt: existing?.joinedAt ?? now
        }
      : {
          ...existing!,
          status: 'left',
          leftAt: now
        }
    const event = memberEvent(
      this.createId,
      request.roomId,
      request.agentId,
      request.present ? 'member_added' : 'member_removed',
      this.createId('room-correlation'),
      now,
      request.idempotencyKey,
      intentHash
    )
    this.repository.putMemberWithEvent(member, event)
    return this.getRoom(request.roomId)
  }

  appendOperatorMessage(input: unknown): RoomV2EventDraft & { sequence: number } {
    const request = RoomV2AppendMessageRequestSchema.parse(input)
    const intentHash = fingerprintIntent('room.message.append', request)
    const replay = findMatchingReplay(
      this.repository,
      request.roomId,
      request.idempotencyKey,
      intentHash
    )
    if (replay) {
      return replay
    }
    const room = this.requireRoom(request.roomId)
    if (room.status !== 'active') {
      throw new Error('room_archived')
    }
    return this.repository.appendEvent(
      operatorMessageEvent(discussionRecipients(room, this.repository, request), {
        agents: this.dependencies.listAgents(),
        members: this.repository.listMembers(room.id),
        intentHash,
        createId: this.createId,
        createdAt: this.now().toISOString()
      })
    ).event
  }

  listEvents(input: unknown) {
    const request = RoomV2EventListRequestSchema.parse(input)
    this.requireRoom(request.roomId)
    return this.repository.listEvents(request.roomId, request)
  }

  markRead(input: unknown) {
    const request = RoomV2MarkReadRequestSchema.parse(input)
    this.requireRoom(request.roomId)
    const latestSequence =
      this.repository
        .listEvents(request.roomId, {
          beforeSequence: Number.MAX_SAFE_INTEGER,
          limit: 1
        })
        .events.at(-1)?.sequence ?? 0
    if (request.sequence > latestSequence) {
      throw new Error('room_read_marker_ahead')
    }
    return this.repository.markRead({
      schemaVersion: 2,
      roomId: request.roomId,
      reader: { kind: 'operator', id: LOCAL_OPERATOR_ID },
      sequence: request.sequence,
      updatedAt: this.now().toISOString()
    })
  }

  private requireRoom(roomId: string): RoomV2 {
    const room = this.repository.getRoom(roomId)
    if (!room) {
      throw new Error('room_not_found')
    }
    return room
  }
}
