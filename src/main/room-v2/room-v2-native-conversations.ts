import { supportsExactRoomNativeTurn } from './room-v2-native-conversation-dependencies'
import { roomNativeConversationForEvent } from './room-v2-native-event-conversation'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { roomNativeReviewParticipant } from './room-v2-native-review-participant'
import { randomUUID } from 'node:crypto'
import type { RoomV2CreationContext } from '../../shared/room-v2-conversation-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { RoomV2Repository } from './room-v2-repository'
import type {
  OpenRoomConversation,
  RoomV2NativeConversationDependencies
} from './room-v2-native-conversation-dependencies'
export type { OpenRoomConversation } from './room-v2-native-conversation-dependencies'
import { roomNativeCreateUnconfirmed, roomNativeOpenError } from './room-v2-native-diagnostics'
import { waitForRoomNativeCall } from './room-v2-native-call-lifetime'
import {
  requireActiveRoomConversationMember,
  requireRoomMembershipGeneration,
  resolveRoomNativeConversationContext,
  roomNativeSessionBinding,
  isRoomNativeSessionId
} from './room-v2-native-context'
import { createNativeChatSession } from '../ipc/native-chat-create-session'
import type { RoomV2ConversationStore } from './room-v2-conversation-store'

/** Only Room binding facts are written here; the Agent's private session is never replaced. */
export class RoomV2NativeConversations {
  private readonly claims: RoomV2ConversationStore
  private readonly now: () => Date
  private readonly createClaimId: () => string

  constructor(
    private readonly repository: RoomV2Repository,
    private readonly deps: RoomV2NativeConversationDependencies,
    item?: { roomId: string; itemId: string }
  ) {
    this.claims = item
      ? repository.itemConversations(item.roomId, item.itemId)
      : repository.conversations
    this.now = deps.now ?? (() => new Date())
    this.createClaimId = deps.createClaimId ?? randomUUID
  }

  forEvent = (event: RoomV2Event) => roomNativeConversationForEvent(this.repository, this, event)

  forItem(roomId: string, itemId: string): RoomV2NativeConversations {
    return new RoomV2NativeConversations(this.repository, this.deps, { roomId, itemId })
  }

  prepare(roomId: string, agentId: string): void | Promise<void> {
    requireActiveRoomConversationMember(this.repository, roomId, agentId)
    return this.deps.prepareContext?.(agentId)
  }

  preflight(roomId: string, agentId: string) {
    requireActiveRoomConversationMember(this.repository, roomId, agentId)
    const context = this.context(agentId, roomId)
    const adapter = this.deps.adapters.get(context.provider)
    if (!adapter?.capabilities.send) {
      throw new Error('room_native_provider_not_ready')
    }
    const claim = this.claims.get(roomId, agentId)
    if (claim) {
      this.requireGeneration(roomId, agentId, claim.membershipEpoch)
      if (JSON.stringify(claim.context) !== JSON.stringify(context)) {
        throw new Error('room_creation_context_conflict')
      }
      if (claim.state !== 'bound') {
        throw new Error('room_creation_needs_attention')
      }
      if (this.claims.binding(roomId, agentId)?.status !== 'active') {
        throw new Error('room_native_binding_inactive')
      }
    } else if (this.claims.binding(roomId, agentId)) {
      throw new Error('room_creation_existing_binding_requires_review')
    } else if (!adapter.createSession) {
      throw new Error('room_native_provider_not_ready')
    }
    return { context, adapter, claim }
  }

  async open(roomId: string, agentId: string, signal?: AbortSignal): Promise<OpenRoomConversation> {
    signal?.throwIfAborted()
    const preparation = this.prepare(roomId, agentId)
    if (preparation) {
      await preparation
    }
    signal?.throwIfAborted()
    const { context, adapter, claim } = this.preflight(roomId, agentId)
    if (claim) {
      return this.resume(roomId, agentId, context, adapter, signal)
    }
    if (!adapter.createSession) {
      throw new Error('room_native_provider_not_ready')
    }
    const creation = this.claims.claim({
      roomId,
      agentId,
      context,
      claimId: this.createClaimId(),
      createdAt: this.now().toISOString()
    })
    if (!creation.claimed) {
      if (creation.claim.state !== 'bound') {
        throw new Error('room_creation_needs_attention')
      }
      return this.resume(roomId, agentId, context, adapter, signal)
    }
    let opened: OpenRoomConversation
    try {
      const model = this.deps.sessionModel?.(agentId)
      const createBinding = {
        ...roomNativeSessionBinding(agentId, '', context),
        ...(model ? { model } : {})
      }
      const created = await waitForRoomNativeCall(
        createNativeChatSession(null, this.deps.adapters, null, {
          binding: createBinding,
          cwd: context.cwd,
          creationId: creation.claim.claimId,
          tools:
            adapter.supportsTools && this.deps.toolsForConversation
              ? this.deps.toolsForConversation(roomId, agentId)
              : undefined,
          assertCurrent: () => {
            this.claims.get(roomId, agentId)
            // A cold provider establishes its owner; compare after creation and hold uncertainty.
            this.requireGeneration(roomId, agentId, creation.claim.membershipEpoch)
          }
        }),
        signal
      )
      signal?.throwIfAborted()
      const sessionId =
        context.provider === 'hermes'
          ? created.providerSessionId
          : (created.providerSessionId ?? created.runtimeSessionId)
      if (
        !sessionId ||
        !isRoomNativeSessionId(sessionId) ||
        !isRoomNativeSessionId(created.runtimeSessionId)
      ) {
        throw new Error('room_native_identity_missing')
      }
      this.requireCurrent(roomId, agentId, context)
      this.requireGeneration(roomId, agentId, creation.claim.membershipEpoch)
      this.claims.complete(creation.claim.claimId, {
        schemaVersion: 2,
        roomId,
        agentId,
        provider: context.provider,
        sessionRef: sessionId,
        status: 'active',
        capabilityEpoch: 1,
        membershipEpoch: creation.claim.membershipEpoch ?? 0,
        lastDeliveredSequence: 0,
        updatedAt: this.now().toISOString()
      })
      opened = {
        binding: roomNativeSessionBinding(agentId, sessionId, context),
        adapter,
        runtimeSessionId: created.runtimeSessionId
      }
    } catch (cause) {
      // Creation may have reached the provider. Persist uncertainty; never retry by creating again.
      this.claims.hold(creation.claim.claimId, this.now().toISOString(), signal?.aborted)
      throw roomNativeCreateUnconfirmed(agentId, cause)
    }
    // The durable SID survives metadata-owner failure; retry resumes it instead of creating again.
    await waitForRoomNativeCall(
      adapter.ensureCreatedSession?.(opened.binding) ?? Promise.resolve(),
      signal
    )
    await this.deps.inheritSessionOptions?.(agentId, opened.binding, adapter)
    signal?.throwIfAborted()
    this.requireCurrent(roomId, agentId, context)
    this.requireGeneration(roomId, agentId, creation.claim.membershipEpoch)
    return opened
  }

  reviewParticipant(roomId: string, agentId: string) {
    const { context, claim } = this.preflight(roomId, agentId)
    return roomNativeReviewParticipant(
      agentId,
      context,
      claim,
      this.claims.binding(roomId, agentId)
    )
  }

  supportsExactTurn(agentId: string): boolean {
    const context = this.context(agentId)
    const adapter = this.deps.adapters.get(context.provider)
    return supportsExactRoomNativeTurn(adapter)
  }

  recoveryBinding(roomId: string, agentId: string, originalSessionRef?: string) {
    requireActiveRoomConversationMember(this.repository, roomId, agentId)
    const claim = this.claims.get(roomId, agentId)
    const saved = this.claims.binding(roomId, agentId)
    const context = this.context(agentId, roomId)
    if (
      claim?.state !== 'bound' ||
      !saved ||
      (saved.status !== 'stale' && !(originalSessionRef && saved.status === 'active')) ||
      saved.provider !== context.provider ||
      JSON.stringify(claim.context) !== JSON.stringify(context)
    ) {
      throw new Error('room_recovery_binding_mismatch')
    }
    this.requireGeneration(roomId, agentId, saved.membershipEpoch)
    const adapter = this.deps.adapters.get(context.provider)
    if (!adapter) {
      throw new Error('room_native_provider_not_ready')
    }
    return {
      binding: roomNativeSessionBinding(agentId, originalSessionRef ?? saved.sessionRef, context),
      adapter
    }
  }

  /** The member's current saved session, for inspecting a wake it still owns. */
  savedSessionBinding(roomId: string, agentId: string) {
    const { context, adapter, claim } = this.preflight(roomId, agentId)
    const saved = this.claims.binding(roomId, agentId)
    if (!claim || !saved) {
      throw new Error('room_recovery_binding_mismatch')
    }
    this.requireGeneration(roomId, agentId, saved.membershipEpoch)
    return { binding: roomNativeSessionBinding(agentId, saved.sessionRef, context), adapter }
  }

  private async resume(
    roomId: string,
    agentId: string,
    context: RoomV2CreationContext,
    adapter: NativeSessionAdapter,
    signal?: AbortSignal
  ): Promise<OpenRoomConversation> {
    const saved = this.claims.binding(roomId, agentId)
    if (!saved || saved.status !== 'active') {
      throw new Error('room_native_binding_inactive')
    }
    const binding = roomNativeSessionBinding(agentId, saved.sessionRef, context)
    try {
      await waitForRoomNativeCall(
        adapter.ensureCreatedSession?.(binding) ?? Promise.resolve(),
        signal
      )
      const resumed = await waitForRoomNativeCall(
        adapter.resume(
          binding,
          ...(adapter.supportsTools && this.deps.toolsForConversation
            ? [this.deps.toolsForConversation(roomId, agentId)]
            : [])
        ),
        signal
      )
      signal?.throwIfAborted()
      this.requireCurrent(roomId, agentId, context)
      this.requireGeneration(roomId, agentId, saved.membershipEpoch)
      const current = this.claims.binding(roomId, agentId)
      if (
        current?.status !== 'active' ||
        current.sessionRef !== saved.sessionRef ||
        !isRoomNativeSessionId(resumed.runtimeSessionId)
      ) {
        throw new Error('room_native_binding_inactive')
      }
      return { binding, adapter, runtimeSessionId: resumed.runtimeSessionId }
    } catch (error) {
      throw roomNativeOpenError(error, 'room_native_resume_unconfirmed', { targetAgentId: agentId })
    }
  }

  assertCurrent(roomId: string, agentId: string, opened: OpenRoomConversation): void {
    const claim = this.claims.get(roomId, agentId)
    const saved = this.claims.binding(roomId, agentId)
    if (
      !claim ||
      claim.state !== 'bound' ||
      saved?.status !== 'active' ||
      saved.sessionRef !== opened.binding.sessionId ||
      saved.provider !== opened.binding.agent
    ) {
      throw new Error('room_native_binding_inactive')
    }
    this.requireCurrent(roomId, agentId, claim.context)
    this.requireGeneration(roomId, agentId, claim.membershipEpoch)
  }

  private requireGeneration(roomId: string, agentId: string, epoch = 0): void {
    requireRoomMembershipGeneration(this.repository, roomId, agentId, epoch)
  }

  private context(agentId: string, roomId?: string): RoomV2CreationContext {
    return resolveRoomNativeConversationContext(
      {
        getConversationCreation: (room, agent) => this.claims.get(room, agent),
        getConversationBinding: (room, agent) => this.claims.binding(room, agent)
      },
      this.deps.resolveContext,
      agentId,
      roomId
    )
  }

  private requireCurrent(roomId: string, agentId: string, expected: RoomV2CreationContext): void {
    requireActiveRoomConversationMember(this.repository, roomId, agentId)
    if (JSON.stringify(this.context(agentId, roomId)) !== JSON.stringify(expected)) {
      throw new Error('room_creation_context_conflict')
    }
  }
}
