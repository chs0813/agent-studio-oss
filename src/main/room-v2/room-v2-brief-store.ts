import { RoomV2BriefItems, type RoomBriefReference } from './room-v2-brief-items'
import { roomBriefDeliveryPrefix } from './room-v2-brief-injection'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { randomUUID } from 'node:crypto'
import {
  RoomBriefSchema,
  type RoomBrief,
  type RoomBriefGeneration
} from '../../shared/room-v2-brief'
import {
  RoomV2ContextSnapshotSchema,
  ROOM_LOCAL_OPERATOR_ID,
  type RoomV2Actor
} from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import { RoomV2CoreStore } from './room-v2-core-store'
import { RoomV2ContextPolicy } from './room-v2-context-policy'

export class RoomV2BriefStore {
  readonly items: RoomV2BriefItems
  private references?: (roomId: string) => RoomBriefReference[]
  private responsible?: (roomId: string, agentId: string) => boolean
  private readonly core: RoomV2CoreStore
  private readonly policy: RoomV2ContextPolicy
  constructor(
    private readonly db: RoomV2Database,
    private readonly snapshots: Pick<RoomV2DomainStore, 'putContextSnapshot'>
  ) {
    this.items = new RoomV2BriefItems(db, this)
    this.core = new RoomV2CoreStore(db)
    this.policy = new RoomV2ContextPolicy(db, this.core)
  }

  setReferenceReader(read: (roomId: string) => RoomBriefReference[]): void {
    this.references = read
  }

  pendingReferences(roomId: string, actor: RoomV2Actor): RoomBriefReference[] {
    this.authorize(roomId, actor)
    return [...(this.references?.(roomId) ?? []), ...this.items.pending(roomId)].slice(0, 3)
  }

  setResponsibleReader(read: (roomId: string, agentId: string) => boolean): void {
    this.responsible = read
  }

  deliveryPrefix(
    roomId: string,
    agentId: string,
    eventId: string,
    binding?: NativeSessionBinding
  ): string {
    const existing = this.db
      .prepare(
        'SELECT 1 FROM room_brief_injections WHERE room_id = ? AND agent_id = ? AND event_id = ?'
      )
      .get(roomId, agentId, eventId)
    const policy = this.policy.read(roomId)
    if (!existing && (policy?.confidentiality !== 'non_confidential' || !policy.itemSessions)) {
      return ''
    }
    const actor: RoomV2Actor = { kind: 'agent', id: agentId }
    this.authorize(roomId, actor)
    return roomBriefDeliveryPrefix(
      this.db,
      roomId,
      agentId,
      eventId,
      () => this.read(roomId, actor),
      () => this.pendingReferences(roomId, actor),
      binding
    )
  }

  claimGeneration(roomId: string, key: string): boolean {
    this.policy.assertItemSessions(roomId)
    return (
      Number(
        this.db
          .prepare(`INSERT INTO room_brief_generation_receipts(room_id, trigger_key, state)
      VALUES (?, ?, 'started') ON CONFLICT DO NOTHING`)
          .run(roomId, key).changes
      ) === 1
    )
  }

  finishGeneration(roomId: string, key: string, state: 'completed' | 'failed'): void {
    this.db
      .prepare(
        'UPDATE room_brief_generation_receipts SET state = ? WHERE room_id = ? AND trigger_key = ?'
      )
      .run(state, roomId, key)
  }

  authorize(roomId: string, actor: RoomV2Actor, write = false): void {
    this.policy.assertItemSessions(roomId)
    const room = this.core.getRoom(roomId)
    if (
      actor.kind === 'operator' &&
      (actor.id === ROOM_LOCAL_OPERATOR_ID ||
        (room?.createdBy.kind === 'operator' && room.createdBy.id === actor.id))
    ) {
      return
    }
    const member = this.core
      .listMembers(roomId)
      .find((entry) => entry.agentId === actor.id && entry.status === 'active')
    if (
      actor.kind !== 'agent' ||
      !member ||
      (write &&
        !['owner', 'moderator'].includes(member.role) &&
        !this.responsible?.(roomId, actor.id))
    ) {
      throw new Error('room_brief_forbidden')
    }
  }

  read(roomId: string, actor: RoomV2Actor): RoomBrief | null {
    return this.readRevision(roomId, actor, true)
  }

  latest(roomId: string, actor: RoomV2Actor): RoomBrief | null {
    return this.readRevision(roomId, actor, false)
  }

  private readRevision(roomId: string, actor: RoomV2Actor, humanFirst: boolean): RoomBrief | null {
    this.authorize(roomId, actor)
    const row = this.db
      .prepare(`SELECT b.metadata_json, s.snapshot_json FROM room_brief_revisions b
      JOIN room_context_snapshots s ON s.snapshot_id = b.snapshot_id WHERE b.room_id = ?
      ORDER BY ${humanFirst ? 'b.human_revision DESC,' : ''} b.revision DESC LIMIT 1`)
      .get(roomId)
    if (!row) {
      return null
    }
    const snapshot = RoomV2ContextSnapshotSchema.parse(JSON.parse(String(row.snapshot_json)))
    const metadata = JSON.parse(String(row.metadata_json))
    return RoomBriefSchema.parse({ ...metadata, summary: snapshot.summary })
  }

  publish(roomId: string, actor: RoomV2Actor, summary: string, parentId: string | null): RoomBrief {
    this.authorize(roomId, actor, true)
    return this.save(roomId, actor, summary, parentId, 'human', 0, null)
  }

  draft(
    roomId: string,
    actor: RoomV2Actor,
    result: RoomBriefGeneration,
    parentId: string | null,
    covered: number
  ): RoomBrief {
    this.authorize(roomId, actor, true)
    if (
      !/^claude-haiku(?:-|$)/.test(result.model) ||
      !Number.isFinite(result.inputTokens) ||
      result.inputTokens <= 0
    ) {
      throw new Error('room_brief_model_unverified')
    }
    if (!Number.isFinite(result.outputTokens) || result.outputTokens > 2000) {
      throw new Error('room_brief_too_long')
    }
    return this.save(roomId, actor, result.summary, parentId, 'machine', covered, result)
  }

  private save(
    roomId: string,
    actor: RoomV2Actor,
    summary: string,
    parentId: string | null,
    origin: RoomBrief['origin'],
    covered: number,
    result: RoomBriefGeneration | null
  ): RoomBrief {
    // UTF-8 bytes bound token count without introducing a second tokenizer.
    if (!summary.trim() || Buffer.byteLength(summary, 'utf8') > 2000) {
      throw new Error('room_brief_too_long')
    }
    this.db.exec('SAVEPOINT room_brief_revision')
    try {
      const current = this.read(roomId, actor)
      if ((current?.id ?? null) !== parentId) {
        throw new Error('room_brief_revision_conflict')
      }
      const brief = RoomBriefSchema.parse({
        id: randomUUID(),
        roomId,
        summary: summary.trim(),
        coveredThroughSequence: Math.max(covered, current?.coveredThroughSequence ?? 0),
        origin,
        parentId,
        author: actor,
        model: result?.model ?? null,
        inputTokens: result?.inputTokens ?? null,
        outputTokens: result?.outputTokens ?? null,
        createdAt: new Date().toISOString()
      })
      this.snapshots.putContextSnapshot({
        schemaVersion: 2,
        id: brief.id,
        roomId,
        summary: brief.summary,
        coveredThroughSequence: brief.coveredThroughSequence,
        createdAt: brief.createdAt
      })
      this.db
        .prepare(`INSERT INTO room_brief_revisions(snapshot_id, room_id, human_revision, metadata_json)
        VALUES (?, ?, ?, ?)`)
        .run(
          brief.id,
          roomId,
          origin === 'human' ? 1 : 0,
          JSON.stringify(brief, (key, value) => (key === 'summary' ? undefined : value))
        )
      this.db.exec('RELEASE room_brief_revision')
      return brief
    } catch (error) {
      this.db.exec('ROLLBACK TO room_brief_revision')
      this.db.exec('RELEASE room_brief_revision')
      throw error
    }
  }
}
