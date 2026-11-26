import { createHash } from 'node:crypto'
import { StudioNativeQueueReviewReferenceSchema } from '../../shared/studio-execution-review'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import {
  nativeChatQueueNeedsReview,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { executionReviewRequestId, nativeQueueReviewAttentionId } from './studio-approval-attention'
import { canonicalPermissionArguments } from './studio-permission-request-origin'

type Reference = Extract<StudioExecutionReviewReference, { kind: 'native_queue' }>
type Queue = Pick<
  NativeChatMessageQueue,
  | 'listUnknownManagedRequests'
  | 'findManagedRequestAttempt'
  | 'reviewManagedRequest'
  | 'reconcileManagedRequest'
  | 'subscribeAll'
  | 'abandonManagedRequest'
>

/** An adapter to the original private queue; this object stores no requests or decisions. */
export class StudioNativeQueueReviewSource {
  constructor(
    private readonly deps: {
      queue: Queue
      repository: RoomV2Repository
      homeRoom: (agentId: string) => string | null
      projectFor: (binding: NativeSessionBinding) => string | null
    }
  ) {}

  subscribe = (changed: () => void) => this.deps.queue.subscribeAll(changed)
  async recoverPending(): Promise<void> {
    for (const item of this.deps.queue.listUnknownManagedRequests()) {
      if (item.binding.managedAgentId) {
        await this.deps.queue.reconcileManagedRequest(
          item.binding.managedAgentId,
          item.idempotencyKey,
          { itemId: item.id }
        )
      }
    }
  }
  pending(): Reference[] {
    let pending: NativeChatQueueItem[]
    try {
      pending = this.deps.queue.listUnknownManagedRequests()
    } catch {
      return []
    }
    return pending.flatMap((item): Reference[] => {
      try {
        const agentId = item.binding.managedAgentId
        // Why: a message the person typed is settled in its own bubble (resend / edit / delete);
        // a second approval card asked them the same question elsewhere. History checks above
        // still run for it, and Agent-sent requests, with nobody watching the chat, keep the card.
        if (!agentId || !item.origin) {
          return []
        }
        if (
          this.deps.repository.findConversationRoom(
            item.binding.agent,
            agentId,
            item.binding.sessionId
          )
        ) {
          return []
        }
        const event = this.deps.repository.findEventById(
          executionReviewRequestId(nativeQueueReviewAttentionId(item.id))
        )
        const action = event?.recoveryReference ?? event?.executionReviewAction
        if (
          event &&
          (!action ||
            action.kind !== 'native_queue' ||
            action.queueItemId !== item.id ||
            action.agentId !== agentId)
        ) {
          return []
        }
        const roomId = action?.roomId ?? this.deps.homeRoom(agentId)
        return roomId ? [this.make(item, roomId)] : []
      } catch {
        return []
      }
    })
  }
  reference(reference: Reference): Reference {
    const item = this.item(reference)
    if (!item || !nativeChatQueueNeedsReview(item)) {
      throw new Error('studio_execution_review_source_changed')
    }
    return this.make(item, reference.roomId)
  }
  originalRequest(reference: Reference) {
    const item = this.item(reference)
    if (!item) {
      throw new Error('studio_execution_review_source_changed')
    }
    return {
      itemId: item.id,
      text: item.text,
      status: item.status,
      errorCode: item.errorCode,
      failureKind: item.failureKind,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }
  }
  read = (reference: Reference) =>
    this.deps.queue.reviewManagedRequest({
      managedAgentId: reference.agentId,
      idempotencyKey: reference.idempotencyKey,
      itemId: reference.queueItemId
    })
  async recover(reference: Reference): Promise<boolean> {
    const item = await this.deps.queue.reconcileManagedRequest(
      reference.agentId,
      reference.idempotencyKey,
      { itemId: reference.queueItemId }
    )
    return !!item && item.id === reference.queueItemId && this.terminal(item)
  }
  abandon(reference: Reference, decision: Parameters<Queue['abandonManagedRequest']>[3]) {
    return this.deps.queue.abandonManagedRequest(
      reference.agentId,
      reference.idempotencyKey,
      reference.queueItemId,
      decision
    )
  }
  settled(reference: Reference): boolean {
    try {
      const item = this.item(reference)
      return !!item && this.terminal(item)
    } catch {
      return false
    }
  }
  private terminal(item: NativeChatQueueItem): boolean {
    return (
      ['completed', 'failed', 'interrupted', 'cancelled'].includes(item.status) &&
      !nativeChatQueueNeedsReview(item)
    )
  }
  private item(reference: Reference) {
    return (
      this.deps.queue.findManagedRequestAttempt(
        reference.agentId,
        reference.idempotencyKey,
        reference.queueItemId
      )?.item ?? null
    )
  }
  private make(item: NativeChatQueueItem, roomId: string): Reference {
    return StudioNativeQueueReviewReferenceSchema.parse({
      schemaVersion: 1,
      kind: 'native_queue',
      roomId,
      attentionId: nativeQueueReviewAttentionId(item.id),
      queueItemId: item.id,
      idempotencyKey: item.idempotencyKey,
      agentId: item.binding.managedAgentId,
      provider: item.binding.agent,
      sessionId: item.binding.sessionId,
      turnId: item.turnId ?? null,
      binding: item.binding,
      projectId: this.deps.projectFor(item.binding),
      sourceHash: createHash('sha256')
        .update(
          JSON.stringify(
            canonicalPermissionArguments({
              id: item.id,
              idempotencyKey: item.idempotencyKey,
              hostKey: item.hostKey,
              binding: item.binding,
              text: item.text,
              attachments: item.attachments,
              origin: item.origin,
              notificationContext: item.notificationContext,
              createdAt: item.createdAt,
              turnId: item.turnId,
              historyRetried: item.historyRetried
            })
          )
        )
        .digest('hex')
    })
  }
}
