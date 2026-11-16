import { z } from 'zod'
import {
  RoomV2ConversationBindingSchema,
  type RoomV2ConversationBinding
} from '../../shared/room-v2-types'
import { RoomV2CreationClaimSchema } from '../../shared/room-v2-conversation-types'
import type { RoomV2Database } from './room-v2-database'
import { readJson, assertRoomExists } from './room-v2-record-utils'
import { assertMembershipEpoch } from './room-v2-membership'

export class RoomV2ConversationBindingStore {
  private readonly bindings: string
  private readonly claims: string
  constructor(
    private readonly db: RoomV2Database,
    private readonly scope = 'legacy'
  ) {
    this.bindings =
      scope === 'legacy' ? 'room_conversation_bindings' : 'room_item_conversation_bindings'
    this.claims =
      scope === 'legacy'
        ? 'room_conversation_creation_claims'
        : 'room_item_conversation_creation_claims'
  }
  putConversationBinding(input: unknown, creationClaimId?: string): RoomV2ConversationBinding {
    // A savepoint also supports completion's outer transaction. The claim read
    // and binding publication must share one snapshot, including legacy callers.
    this.db.exec('SAVEPOINT room_binding_write')
    try {
      const saved = this.writeConversationBinding(input, creationClaimId)
      this.db.exec('RELEASE room_binding_write')
      return saved
    } catch (error) {
      this.db.exec('ROLLBACK TO room_binding_write')
      this.db.exec('RELEASE room_binding_write')
      throw error
    }
  }

  private writeConversationBinding(
    input: unknown,
    creationClaimId?: string
  ): RoomV2ConversationBinding {
    const binding = RoomV2ConversationBindingSchema.parse(input)
    assertRoomExists(this.db, binding.roomId)
    const claim = readJson(
      this.db,
      `SELECT claim_json AS value_json FROM ${this.claims} WHERE room_id = ? AND agent_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`,
      [binding.roomId, binding.agentId, ...(this.scope === 'legacy' ? [] : [this.scope])],
      RoomV2CreationClaimSchema
    )
    if (claim && claim.state !== 'bound' && claim.claimId !== creationClaimId) {
      throw new Error('room_binding_creation_claim_required')
    }
    if (claim && claim.context.provider !== binding.provider) {
      throw new Error('room_creation_claim_mismatch')
    }
    const existing = this.getConversationBinding(binding.roomId, binding.agentId)
    if (claim && binding.status === 'active') {
      assertMembershipEpoch(this.db, binding.roomId, binding.agentId, claim.membershipEpoch)
      if ((binding.membershipEpoch ?? 0) !== (claim.membershipEpoch ?? 0)) {
        throw new Error('room_membership_generation_changed')
      }
    }
    if (claim?.state === 'bound' && !existing) {
      throw new Error('room_creation_bound_session_missing')
    }
    if (
      existing &&
      (existing.provider !== binding.provider || existing.sessionRef !== binding.sessionRef)
    ) {
      throw new Error('room_binding_identity_conflict')
    }
    if (existing && binding.lastDeliveredSequence < existing.lastDeliveredSequence) {
      throw new Error('room_binding_sequence_regression')
    }
    const ownerRow = this.db
      .prepare(`SELECT room_id, agent_id, 'legacy' AS conversation_scope FROM room_conversation_bindings
      WHERE provider = ? AND json_extract(binding_json, '$.sessionRef') = ?
      UNION ALL SELECT room_id, agent_id, conversation_scope FROM room_item_conversation_bindings
      WHERE provider = ? AND json_extract(binding_json, '$.sessionRef') = ?`)
      .get(binding.provider, binding.sessionRef, binding.provider, binding.sessionRef)
    const owner = z
      .object({ room_id: z.string(), agent_id: z.string(), conversation_scope: z.string() })
      .optional()
      .parse(ownerRow)
    if (
      owner &&
      (owner.room_id !== binding.roomId ||
        owner.agent_id !== binding.agentId ||
        owner.conversation_scope !== this.scope)
    ) {
      throw new Error('room_binding_session_already_owned')
    }
    const result = this.db
      .prepare(
        `INSERT INTO ${this.bindings}(
           room_id, agent_id, provider, status, binding_json, updated_at${this.scope === 'legacy' ? '' : ', conversation_scope'}
         ) VALUES (?, ?, ?, ?, ?, ?${this.scope === 'legacy' ? '' : ', ?'})
         ON CONFLICT(room_id, agent_id${this.scope === 'legacy' ? '' : ', conversation_scope'}) DO UPDATE SET
           provider = excluded.provider, status = excluded.status,
           binding_json = excluded.binding_json, updated_at = excluded.updated_at
         WHERE ${this.bindings}.provider = excluded.provider
           AND json_extract(${this.bindings}.binding_json, '$.sessionRef') = json_extract(excluded.binding_json, '$.sessionRef')
           AND json_extract(${this.bindings}.binding_json, '$.lastDeliveredSequence') <= json_extract(excluded.binding_json, '$.lastDeliveredSequence')`
      )
      .run(
        binding.roomId,
        binding.agentId,
        binding.provider,
        binding.status,
        JSON.stringify(binding),
        binding.updatedAt,
        ...(this.scope === 'legacy' ? [] : [this.scope])
      )
    // Keep compare-and-set in SQL too: another connection can win after the reads above.
    if (result.changes === 0 || result.changes === 0n) {
      throw new Error('room_binding_concurrent_update_conflict')
    }
    return binding
  }

  getConversationBinding(roomId: string, agentId: string): RoomV2ConversationBinding | null {
    return readJson(
      this.db,
      `SELECT binding_json AS value_json FROM ${this.bindings}
       WHERE room_id = ? AND agent_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`,
      [roomId, agentId, ...(this.scope === 'legacy' ? [] : [this.scope])],
      RoomV2ConversationBindingSchema
    )
  }
}
