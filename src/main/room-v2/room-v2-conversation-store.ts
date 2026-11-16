import {
  RoomV2CreationClaimSchema,
  RoomV2CreationRequestSchema,
  type RoomV2CreationClaim,
  type RoomV2CreationClaimResult
} from '../../shared/room-v2-conversation-types'
import {
  RoomV2ConversationBindingSchema,
  type RoomV2ConversationBinding
} from '../../shared/room-v2-types'
import { holdInterruptedRoomItemCreations } from './room-v2-item-creation-recovery'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2DomainStore } from './room-v2-domain-store'
import { readJson, readJsonList } from './room-v2-record-utils'
import { assertMembershipEpoch, readMembership } from './room-v2-membership'
import {
  reopenNativeDeliveryForQuota,
  type RoomNativeQuotaReopen
} from './room-v2-native-quota-reopen'

/** Durable creation permits, not a second wake queue. Unknown effects never auto-retry. */
export class RoomV2ConversationStore {
  constructor(
    private readonly db: RoomV2Database,
    private readonly domain: RoomV2DomainStore,
    private readonly scope = 'legacy',
    private readonly guard?: (roomId: string) => void,
    private readonly roomId?: string
  ) {}

  private get bindings(): string {
    return this.scope === 'legacy'
      ? 'room_conversation_bindings'
      : 'room_item_conversation_bindings'
  }

  private get claims(): string {
    return this.scope === 'legacy'
      ? 'room_conversation_creation_claims'
      : 'room_item_conversation_creation_claims'
  }

  binding(roomId: string, agentId: string): RoomV2ConversationBinding | null {
    this.guard?.(roomId)
    return this.domain.getConversationBinding(roomId, agentId)
  }

  /** A proven-unexecuted quota failure goes back to a resumable hold in one transaction. */
  reopenForQuota(input: RoomNativeQuotaReopen): void {
    reopenNativeDeliveryForQuota(this.db, this.domain, input)
  }

  get(roomId: string, agentId: string): RoomV2CreationClaim | null {
    this.guard?.(roomId)
    return readJson(
      this.db,
      `SELECT claim_json AS value_json FROM ${this.claims} WHERE room_id = ? AND agent_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`,
      [roomId, agentId, ...(this.scope === 'legacy' ? [] : [this.scope])],
      RoomV2CreationClaimSchema
    )
  }

  claim(input: unknown): RoomV2CreationClaimResult {
    const request = RoomV2CreationRequestSchema.parse(input)
    this.guard?.(request.roomId)
    return this.transaction(() => {
      this.assertActive(request.roomId, request.agentId)
      const existing = this.get(request.roomId, request.agentId)
      if (existing) {
        assertMembershipEpoch(this.db, request.roomId, request.agentId, existing.membershipEpoch)
        if (JSON.stringify(existing.context) !== JSON.stringify(request.context)) {
          throw new Error('room_creation_context_conflict')
        }
        return { claimed: false, claim: existing }
      }
      if (this.domain.getConversationBinding(request.roomId, request.agentId)) {
        throw new Error('room_creation_existing_binding_requires_review')
      }
      const claim = RoomV2CreationClaimSchema.parse({
        ...request,
        membershipEpoch:
          readMembership(this.db, request.roomId, request.agentId)?.membershipEpoch ?? 0,
        state: 'creating',
        updatedAt: request.createdAt
      })
      this.db
        .prepare(`INSERT INTO ${this.claims}(room_id, agent_id, claim_id, claim_json${this.scope === 'legacy' ? '' : ', conversation_scope'})
        VALUES (?, ?, ?, ?${this.scope === 'legacy' ? '' : ', ?'})`)
        .run(
          claim.roomId,
          claim.agentId,
          claim.claimId,
          JSON.stringify(claim),
          ...(this.scope === 'legacy' ? [] : [this.scope])
        )
      return { claimed: true, claim }
    })
  }

  complete(claimId: string, input: unknown): RoomV2ConversationBinding {
    const binding = RoomV2ConversationBindingSchema.parse(input)
    this.guard?.(binding.roomId)
    return this.transaction(() => {
      const claim = this.byId(claimId)
      if (claim.interruptedAt) {
        throw new Error('room_creation_restart_review_required')
      }
      if (
        claim.roomId !== binding.roomId ||
        claim.agentId !== binding.agentId ||
        claim.context.provider !== binding.provider
      ) {
        throw new Error('room_creation_claim_mismatch')
      }
      this.assertActive(claim.roomId, claim.agentId)
      assertMembershipEpoch(this.db, claim.roomId, claim.agentId, claim.membershipEpoch)
      if ((binding.membershipEpoch ?? 0) !== (claim.membershipEpoch ?? 0)) {
        throw new Error('room_membership_generation_changed')
      }
      const existing = this.domain.getConversationBinding(claim.roomId, claim.agentId)
      if (
        existing &&
        (existing.sessionRef !== binding.sessionRef || existing.provider !== binding.provider)
      ) {
        throw new Error('room_binding_identity_conflict')
      }
      // An old creation completion must not roll back a later cursor or closed status.
      if (existing) {
        if (claim.state !== 'bound') {
          this.save({ ...claim, state: 'bound', updatedAt: existing.updatedAt })
        }
        return existing
      }
      if (claim.state === 'bound') {
        throw new Error('room_creation_bound_session_missing')
      }
      if (binding.status !== 'active' || binding.lastDeliveredSequence !== 0) {
        throw new Error('room_creation_initial_binding_invalid')
      }
      const saved = this.domain.putConversationBinding(binding, claim.claimId)
      this.save({ ...claim, state: 'bound', updatedAt: binding.updatedAt })
      return saved
    })
  }

  hold(claimId: string, updatedAt: string, interrupted = false): RoomV2CreationClaim {
    return this.transaction(() => {
      const claim = this.byId(claimId)
      if (claim.state === 'bound') {
        return claim
      }
      return this.save({
        ...claim,
        state: 'needs_attention',
        updatedAt,
        ...(interrupted ? { interruptedAt: updatedAt } : {})
      })
    })
  }

  /**
   * Forget a member's conversation in one Room so its next delivery opens a new native session.
   * The old session stays with its provider; only Studio's claim and binding to it go. Returns the
   * retired session id, or null when the member had none.
   */
  retire(roomId: string, agentId: string): string | null {
    this.guard?.(roomId)
    return this.transaction(() => {
      const binding = this.domain.getConversationBinding(roomId, agentId)
      this.db
        .prepare(
          `DELETE FROM ${this.claims} WHERE room_id = ? AND agent_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`
        )
        .run(roomId, agentId, ...(this.scope === 'legacy' ? [] : [this.scope]))
      this.db
        .prepare(
          `DELETE FROM ${this.bindings} WHERE room_id = ? AND agent_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`
        )
        .run(roomId, agentId, ...(this.scope === 'legacy' ? [] : [this.scope]))
      return binding?.sessionRef ?? null
    })
  }

  /** Startup only; a prior process may have created a session without publishing its identity. */
  holdInterrupted(updatedAt: string): number {
    return this.transaction(() => {
      const claims = readJsonList(
        this.db,
        `SELECT claim_json AS value_json FROM ${this.claims} WHERE json_extract(claim_json, '$.state') = 'creating' ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`,
        this.scope === 'legacy' ? [] : [this.scope],
        RoomV2CreationClaimSchema
      )
      for (const claim of claims) {
        this.save({ ...claim, state: 'needs_attention', interruptedAt: updatedAt, updatedAt })
      }
      return (
        claims.length +
        (this.scope === 'legacy' ? holdInterruptedRoomItemCreations(this.db, updatedAt) : 0)
      )
    })
  }

  private byId(claimId: string): RoomV2CreationClaim {
    const claim = readJson(
      this.db,
      `SELECT claim_json AS value_json FROM ${this.claims} WHERE claim_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`,
      [claimId, ...(this.scope === 'legacy' ? [] : [this.scope])],
      RoomV2CreationClaimSchema
    )
    if (!claim) {
      throw new Error('room_creation_claim_not_found')
    }
    if (this.roomId && claim.roomId !== this.roomId) {
      throw new Error('room_item_scope_mismatch')
    }
    return claim
  }

  private save(input: RoomV2CreationClaim): RoomV2CreationClaim {
    const claim = RoomV2CreationClaimSchema.parse(input)
    this.db
      .prepare(
        `UPDATE ${this.claims} SET claim_json = ? WHERE claim_id = ? ${this.scope === 'legacy' ? '' : 'AND conversation_scope = ?'}`
      )
      .run(JSON.stringify(claim), claim.claimId, ...(this.scope === 'legacy' ? [] : [this.scope]))
    return claim
  }

  private assertActive(roomId: string, agentId: string): void {
    const room = this.db.prepare('SELECT status FROM rooms WHERE room_id = ?').get(roomId) as
      | { status: string }
      | undefined
    if (room?.status !== 'active') {
      throw new Error('room_creation_room_inactive')
    }
    const member = this.db
      .prepare('SELECT status FROM room_members WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId) as { status: string } | undefined
    if (member?.status !== 'active') {
      throw new Error('room_creation_member_inactive')
    }
  }

  private transaction<T>(effect: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = effect()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
