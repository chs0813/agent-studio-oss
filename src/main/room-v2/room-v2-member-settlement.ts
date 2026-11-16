import { isDeepStrictEqual } from 'node:util'
import type { RoomV2NativeConversations } from './room-v2-native-conversations'
import type { RoomV2NativeRecovery } from './room-v2-native-recovery'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * Settles a member whose Room conversation was fenced by unproven turns, before its next
 * delivery. Exact receipts are checked before idle-session history; unresolved turns stay
 * fenced until the next inspection tick. A failed or cancelled wake never proves native exit.
 */
const attached = new WeakMap<RoomV2NativeConversations, RoomV2MemberSettlement>()

/** Settles a fenced member before delivery, when settlement is attached to its conversations. */
export function settleFencedRoomMember(
  conversations: RoomV2NativeConversations,
  roomId: string,
  agentId: string
): Promise<void> | undefined {
  return attached.get(conversations)?.settle(roomId, agentId)
}

export class RoomV2MemberSettlement {
  private readonly settling = new Map<string, Promise<void>>()

  constructor(
    private readonly repository: RoomV2Repository,
    private readonly conversations: RoomV2NativeConversations,
    private readonly recovery: RoomV2NativeRecovery
  ) {}

  static attach(
    repository: RoomV2Repository,
    conversations: RoomV2NativeConversations,
    recovery: RoomV2NativeRecovery
  ): RoomV2MemberSettlement {
    const settlement = new RoomV2MemberSettlement(repository, conversations, recovery)
    attached.set(conversations, settlement)
    return settlement
  }

  /** Attaches settlement, then settles members fenced by the previous run in the background. */
  static attachAndSettle(
    repository: RoomV2Repository,
    conversations: RoomV2NativeConversations,
    recovery: RoomV2NativeRecovery
  ): void {
    void RoomV2MemberSettlement.attach(repository, conversations, recovery).settleAll()
  }

  /**
   * After a restart the in-flight turns are unproven; settle every fenced member now instead
   * of leaving "needs confirmation" cards until someone writes to them again.
   */
  settleAll(): Promise<unknown> {
    return Promise.all(
      this.repository.listRooms().flatMap((room) =>
        this.repository.listMembers(room.id).flatMap((member) => {
          const settling = this.settle(room.id, member.agentId)
          return settling ? [settling] : []
        })
      )
    )
  }

  /** Nothing for an unfenced member; one settlement per member, shared by concurrent sends. */
  settle(roomId: string, agentId: string): Promise<void> | undefined {
    if (this.repository.getConversationBinding(roomId, agentId)?.status !== 'stale') {
      return undefined
    }
    const key = `${roomId}\u0000${agentId}`
    const existing = this.settling.get(key)
    if (existing) {
      return existing
    }
    const settlement = this.run(roomId, agentId)
      .catch(() => undefined)
      .finally(() => this.settling.delete(key))
    this.settling.set(key, settlement)
    return settlement
  }

  private async run(roomId: string, agentId: string): Promise<void> {
    for (const attentionId of this.recovery.openRecoveryAttention(roomId, agentId)) {
      try {
        await this.recovery.recover(roomId, attentionId)
        continue
      } catch {
        // Keep unresolved execution fenced; the inspection clock will revisit it.
      }
    }
    await this.reactivateOrphanedFence(roomId, agentId)
  }

  /** A fence whose recovery items were all closed elsewhere must not outlive them. */
  private async reactivateOrphanedFence(roomId: string, agentId: string): Promise<void> {
    const saved = this.repository.getConversationBinding(roomId, agentId)
    if (
      saved?.status !== 'stale' ||
      this.recovery.openRecoveryAttention(roomId, agentId).length > 0
    ) {
      return
    }
    const { binding, adapter } = this.conversations.recoveryBinding(roomId, agentId)
    const state = await adapter
      .inspectExecutionState?.(binding)
      .catch(() => 'unverifiable' as const)
    const current = this.repository.getConversationBinding(roomId, agentId)
    if (state !== 'exited' || !isDeepStrictEqual(saved, current)) {
      return
    }
    this.repository.putConversationBinding({
      ...saved,
      status: 'active',
      updatedAt: new Date().toISOString()
    })
  }
}
