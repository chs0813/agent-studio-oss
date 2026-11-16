import { z } from 'zod'
import type { RoomV2Actor } from '../../shared/room-v2-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2CoreStore } from './room-v2-core-store'

const policySchema = z
  .object({
    confidentiality: z.enum(['non_confidential', 'confidential', 'unclassified']),
    itemSessions: z.boolean(),
    updatedAt: z.iso.datetime({ offset: true }),
    updatedBy: z.object({ kind: z.enum(['operator', 'agent', 'system']), id: z.string().min(1) })
  })
  .strict()
export type RoomContextPolicy = z.infer<typeof policySchema>

/** Separate metadata keeps Room JSON readable by pre-R22 strict schemas. */
export class RoomV2ContextPolicy {
  constructor(
    private readonly db: RoomV2Database,
    private readonly core: RoomV2CoreStore
  ) {}

  read(roomId: string): RoomContextPolicy | null {
    const row = this.db
      .prepare('SELECT policy_json FROM room_context_policies WHERE room_id = ?')
      .get(roomId)
    return row ? policySchema.parse(JSON.parse(String(row.policy_json))) : null
  }

  configure(roomId: string, actor: RoomV2Actor, input: Omit<RoomContextPolicy, 'updatedBy'>): void {
    const room = this.core.getRoom(roomId)
    const member = this.db
      .prepare('SELECT member_json FROM room_members WHERE room_id = ? AND agent_id = ?')
      .get(roomId, actor.id)
    const owner = member
      ? z
          .object({ role: z.string(), status: z.string() })
          .parse(JSON.parse(String(member.member_json)))
      : null
    if (
      !room ||
      !(
        (actor.kind === room.createdBy.kind && actor.id === room.createdBy.id) ||
        (actor.kind === 'agent' && owner?.role === 'owner' && owner.status === 'active')
      )
    ) {
      throw new Error('room_context_policy_forbidden')
    }
    const policy = policySchema.parse({ ...input, updatedBy: actor })
    this.db
      .prepare(`INSERT INTO room_context_policies(room_id, policy_json) VALUES (?, ?)
      ON CONFLICT(room_id) DO UPDATE SET policy_json = excluded.policy_json`)
      .run(roomId, JSON.stringify(policy))
  }

  assertItemSessions(roomId: string, expectedRoom = roomId): void {
    if (roomId !== expectedRoom) {
      throw new Error('room_item_scope_mismatch')
    }
    const room = this.core.getRoom(roomId)
    const policy = this.read(roomId)
    if (
      room?.status !== 'active' ||
      room.kind !== 'group' ||
      policy?.confidentiality !== 'non_confidential' ||
      !policy.itemSessions
    ) {
      throw new Error('room_item_sessions_disabled')
    }
  }
}
