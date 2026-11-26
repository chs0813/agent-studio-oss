import { RoomV2BriefStore } from './room-v2-brief-store'
import { RoomV2ConversationBindingStore } from './room-v2-conversation-binding-store'
import {
  createRoomDeliveryBatch,
  readHeldRoomDeliveries,
  readUnfollowedHeldRoomDeliveries
} from './room-v2-delivery-batch-store'
import { putRoomAttention } from './room-v2-attention-write'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { recordRuntimeDelivery } from '../studio-ops/studio-runtime-event-records'
import { insertRoomDelivery } from './room-v2-delivery-write'
import {
  RoomV2AttentionItemSchema,
  RoomV2ContextSnapshotSchema,
  RoomV2DeliverySchema,
  RoomV2DiscussionGrantSchema,
  RoomV2ReadMarkerSchema,
  RoomV2Schema,
  type RoomV2AttentionItem,
  type RoomV2ContextSnapshot,
  type RoomV2Delivery,
  type RoomV2DiscussionGrant,
  type RoomV2ReadMarker
} from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { ManagedAgentConversation } from '../../shared/managed-agent-session-ownership'
import { assertRoomExists, readJson, readJsonList } from './room-v2-record-utils'

export class RoomV2DomainStore {
  readonly briefs: RoomV2BriefStore
  constructor(
    private readonly db: RoomV2Database,
    private readonly runtimeEvents: StudioRuntimeEventStore,
    private readonly activityChanged?: () => void,
    private readonly conversationScope = 'legacy'
  ) {
    this.briefs = new RoomV2BriefStore(db, this)
  }

  forConversationScope(scope: string) {
    return new RoomV2DomainStore(this.db, this.runtimeEvents, this.activityChanged, scope)
  }

  putDelivery = (input: unknown): RoomV2Delivery =>
    this.insertDelivery(RoomV2DeliverySchema.parse(input))

  listDeliveries(eventId: string): RoomV2Delivery[] {
    return readJsonList(
      this.db,
      `SELECT delivery_json AS value_json FROM room_deliveries
       WHERE event_id = ? ORDER BY agent_id, attempt_id`,
      [eventId],
      RoomV2DeliverySchema
    )
  }

  getDeliveryById(id: string): RoomV2Delivery | null {
    return readJson(
      this.db,
      'SELECT delivery_json AS value_json FROM room_deliveries WHERE delivery_id = ?',
      [id],
      RoomV2DeliverySchema
    )
  }

  findConversationRoom(provider: string, agentId: string, sessionId: string) {
    const rooms = readJsonList(
      this.db,
      `SELECT r.room_json AS value_json
      FROM (SELECT room_id, provider, agent_id, binding_json FROM room_conversation_bindings
        UNION ALL SELECT room_id, provider, agent_id, binding_json FROM room_item_conversation_bindings) AS b
      JOIN rooms AS r ON r.room_id = b.room_id
      WHERE b.provider = ? AND b.agent_id = ? AND json_extract(b.binding_json, '$.sessionRef') = ?
      LIMIT 2`,
      [provider, agentId, sessionId],
      RoomV2Schema
    )
    const room = rooms.length === 1 ? rooms[0] : undefined
    return room ? { roomId: room.id, title: room.title } : null
  }

  /** Every provider session a Room runs for an Agent, so the directory lists it under that Agent. */
  listConversationOwners(): ManagedAgentConversation[] {
    const rows = this.db
      .prepare(
        `SELECT provider, agent_id AS agentId, json_extract(binding_json, '$.sessionRef') AS sessionId
        FROM room_conversation_bindings
        UNION SELECT provider, agent_id, json_extract(binding_json, '$.sessionRef')
        FROM room_item_conversation_bindings`
      )
      .all() as { provider: unknown; agentId: unknown; sessionId: unknown }[]
    return rows.flatMap((row) =>
      typeof row.provider === 'string' &&
      typeof row.agentId === 'string' &&
      typeof row.sessionId === 'string' &&
      row.sessionId
        ? [{ provider: row.provider, agentId: row.agentId, sessionId: row.sessionId }]
        : []
    )
  }

  listHeldDeliveries = (includeClosed = false) => readHeldRoomDeliveries(this.db, includeClosed)

  createDeliveryBatch = (leader: RoomV2Delivery, members: readonly RoomV2Delivery[]) =>
    createRoomDeliveryBatch(this.db, this, leader, members)

  listQuotaHeldDeliveries = () => readUnfollowedHeldRoomDeliveries(this.db, 'quota_exhausted')

  listHistoryRetryDeliveries = () =>
    readUnfollowedHeldRoomDeliveries(this.db, 'room_history_absent')

  insertDelivery(delivery: RoomV2Delivery): RoomV2Delivery {
    const saved = insertRoomDelivery(this.db, delivery)
    recordRuntimeDelivery(this.runtimeEvents, saved)
    this.activityChanged?.()
    return saved
  }

  putConversationBinding = (input: unknown, claimId?: string) =>
    new RoomV2ConversationBindingStore(this.db, this.conversationScope).putConversationBinding(
      input,
      claimId
    )

  getConversationBinding = (roomId: string, agentId: string) =>
    new RoomV2ConversationBindingStore(this.db, this.conversationScope).getConversationBinding(
      roomId,
      agentId
    )

  putDiscussionGrant(input: unknown): RoomV2DiscussionGrant {
    const grant = RoomV2DiscussionGrantSchema.parse(input)
    assertRoomExists(this.db, grant.roomId)
    this.db
      .prepare(
        `INSERT INTO room_discussion_grants(grant_id, room_id, status, grant_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(grant_id) DO UPDATE SET
           status = excluded.status, grant_json = excluded.grant_json,
           updated_at = excluded.updated_at`
      )
      .run(grant.id, grant.roomId, grant.status, JSON.stringify(grant), grant.updatedAt)
    return grant
  }

  listDiscussionGrants(roomId: string): RoomV2DiscussionGrant[] {
    return readJsonList(
      this.db,
      `SELECT grant_json AS value_json FROM room_discussion_grants
       WHERE room_id = ? ORDER BY updated_at DESC`,
      [roomId],
      RoomV2DiscussionGrantSchema
    )
  }

  markRead(input: unknown): RoomV2ReadMarker {
    const marker = RoomV2ReadMarkerSchema.parse(input)
    assertRoomExists(this.db, marker.roomId)
    const existing = this.getReadMarker(marker.roomId, marker.reader.kind, marker.reader.id)
    if (existing && marker.sequence < existing.sequence) {
      throw new Error('room_read_marker_regression')
    }
    this.db
      .prepare(
        `INSERT INTO room_read_markers(
           room_id, reader_kind, reader_id, sequence, marker_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(room_id, reader_kind, reader_id) DO UPDATE SET
           sequence = excluded.sequence, marker_json = excluded.marker_json,
           updated_at = excluded.updated_at`
      )
      .run(
        marker.roomId,
        marker.reader.kind,
        marker.reader.id,
        marker.sequence,
        JSON.stringify(marker),
        marker.updatedAt
      )
    return marker
  }

  getReadMarker(
    roomId: string,
    readerKind: 'operator' | 'agent',
    readerId: string
  ): RoomV2ReadMarker | null {
    return readJson(
      this.db,
      `SELECT marker_json AS value_json FROM room_read_markers
       WHERE room_id = ? AND reader_kind = ? AND reader_id = ?`,
      [roomId, readerKind, readerId],
      RoomV2ReadMarkerSchema
    )
  }

  putContextSnapshot(input: unknown): RoomV2ContextSnapshot {
    const snapshot = RoomV2ContextSnapshotSchema.parse(input)
    assertRoomExists(this.db, snapshot.roomId)
    const existing = readJson(
      this.db,
      'SELECT snapshot_json AS value_json FROM room_context_snapshots WHERE snapshot_id = ?',
      [snapshot.id],
      RoomV2ContextSnapshotSchema
    )
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(snapshot)) {
        throw new Error('room_context_snapshot_identity_conflict')
      }
      return existing
    }
    this.db
      .prepare(
        `INSERT INTO room_context_snapshots(
           snapshot_id, room_id, covered_sequence, snapshot_json, created_at
         ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        snapshot.id,
        snapshot.roomId,
        snapshot.coveredThroughSequence,
        JSON.stringify(snapshot),
        snapshot.createdAt
      )
    return snapshot
  }

  getLatestContextSnapshot(roomId: string): RoomV2ContextSnapshot | null {
    return readJson(
      this.db,
      `SELECT snapshot_json AS value_json FROM room_context_snapshots
       WHERE room_id = ? ORDER BY covered_sequence DESC LIMIT 1`,
      [roomId],
      RoomV2ContextSnapshotSchema
    )
  }

  putAttentionItem = (input: unknown): RoomV2AttentionItem =>
    putRoomAttention(this.db, this.runtimeEvents, input)

  listAttentionItems(
    roomId: string,
    status?: RoomV2AttentionItem['status']
  ): RoomV2AttentionItem[] {
    return readJsonList(
      this.db,
      `SELECT attention_json AS value_json FROM room_attention_items
       WHERE room_id = ? ${status === undefined ? '' : 'AND status = ?'} ORDER BY updated_at DESC`,
      status === undefined ? [roomId] : [roomId, status],
      RoomV2AttentionItemSchema
    )
  }
  getAttentionItem = (roomId: string, attentionId: string): RoomV2AttentionItem | null =>
    readJson(
      this.db,
      `SELECT attention_json AS value_json FROM room_attention_items
      WHERE room_id = ? AND attention_id = ?`,
      [roomId, attentionId],
      RoomV2AttentionItemSchema
    )
}
