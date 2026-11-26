import {
  nativeChatQueuePrompt,
  nativeChatQueueScopeKey,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { NativeChatQueueOwner } from './native-chat-message-queue-owner'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { appendNativeQueueInput } from './native-chat-queue-append'
import type { NativeChatToolActivityTracker } from './native-chat-tool-activity-tracker'

/**
 * A supplement from the same sender is written into the running turn only where the system
 * itself takes input mid-turn (Codex turn/steer, Claude stdin, Hermes /steer), the way their own
 * apps do. Every other system keeps it queued until the reply ends, like Gemini CLI's queue:
 * Studio no longer stops a reply on its own to fold a message in.
 */
const RUNNING: readonly NativeChatQueueItem['status'][] = ['submitted', 'working']

/** Same person typing in this chat, or the same Agent's private requests. */
export function sameNativeQueueSender(a: NativeChatQueueItem, b: NativeChatQueueItem): boolean {
  if (a.operatorSent && b.operatorSent) {
    return true
  }
  return (
    a.origin?.kind === 'agent_direct' &&
    b.origin?.kind === 'agent_direct' &&
    a.origin.direction === 'request' &&
    b.origin.direction === 'request' &&
    a.origin.fromAgentId === b.origin.fromAgentId
  )
}

/** The waiting messages at the head of the queue that only add to the reply in progress. */
export function autoSteerCandidates(
  items: readonly NativeChatQueueItem[],
  active: NativeChatQueueItem
): NativeChatQueueItem[] {
  const candidates: NativeChatQueueItem[] = []
  for (const item of items) {
    if (item.status !== 'queued' || item.merge) {
      continue
    }
    // Why stop at the first other message: merging past it would reorder the queue.
    if (
      !sameNativeQueueSender(active, item) ||
      item.notificationOnly ||
      item.attachments?.length ||
      item.easelRetry ||
      item.retryOfItemId
    ) {
      break
    }
    candidates.push(item)
  }
  return candidates
}

export class NativeChatAutoSteer {
  private readonly chains = new Map<string, Promise<void>>()

  constructor(
    private readonly owner: () => NativeChatQueueOwner | null,
    private readonly tools: NativeChatToolActivityTracker
  ) {}

  /** After a restart Studio cannot tell whether a write it had started reached the Agent. */
  recover(owner: NativeChatQueueOwner): void {
    const now = owner.now().toISOString()
    for (const item of owner.store.listOpenItems()) {
      if (item.status === 'queued' && item.merge?.pending) {
        owner.store.put({
          ...item,
          status: 'unknown',
          errorCode: 'native_chat_merge_unverifiable',
          updatedAt: now
        })
      }
    }
  }

  /** A tool call started or ended, or the reply began working: the safe point may have come. */
  event(event: NativeSessionEvent): void {
    if (this.tools.observe(event) || event.lifecycle?.state === 'working') {
      this.request(nativeChatQueueScopeKey({ hostKey: 'local', binding: event.binding }))
    }
  }

  /** Tool calls seen before belong to the previous reply. */
  submitted(scopeKey: string): void {
    this.tools.reset(scopeKey)
    this.request(scopeKey)
  }

  request(scopeKey: string): void {
    const prior = this.chains.get(scopeKey) ?? Promise.resolve()
    const next = prior
      .then(() => this.run(scopeKey))
      .catch((error: unknown) => {
        console.warn(`[native-chat-queue] auto steer failed: ${String(error).slice(0, 200)}`)
      })
      .finally(() => {
        if (this.chains.get(scopeKey) === next) {
          this.chains.delete(scopeKey)
        }
      })
    this.chains.set(scopeKey, next)
  }

  private async run(scopeKey: string): Promise<void> {
    const owner = this.owner()
    if (!owner || owner.isClosed()) {
      return
    }
    const items = owner.store.list(scopeKey)
    const active = items.find((item) => RUNNING.includes(item.status))
    if (!active || active.steerResume || active.cancellationSource) {
      return
    }
    const candidates = autoSteerCandidates(items, active)
    if (candidates.length === 0) {
      return
    }
    if (owner.adapters.get(active.binding.agent)?.appendInput) {
      await this.inject(owner, active, candidates)
    }
  }

  private async inject(
    owner: NativeChatQueueOwner,
    active: NativeChatQueueItem,
    candidates: NativeChatQueueItem[]
  ): Promise<void> {
    for (const candidate of candidates) {
      const fresh = owner.store.get(candidate.id)
      if (!fresh || fresh.status !== 'queued' || fresh.merge || owner.isClosed()) {
        return
      }
      // Recorded before the write, so a restart in between is not mistaken for "not sent".
      owner.store.put({
        ...fresh,
        merge: { intoItemId: active.id, via: 'inject', pending: true },
        updatedAt: owner.now().toISOString()
      })
      owner.emit(fresh)
      let accepted: boolean
      try {
        accepted = await appendNativeQueueInput(
          owner,
          active,
          active.id,
          nativeChatQueuePrompt(fresh),
          fresh.id
        )
      } catch {
        const latest = owner.store.get(fresh.id)
        const parent = owner.store.get(active.id)
        if (latest) {
          owner.store.put({
            ...latest,
            status: 'unknown',
            errorCode: 'native_chat_merge_unverifiable',
            ...(parent?.turnId ? { turnId: parent.turnId } : {}),
            updatedAt: owner.now().toISOString()
          })
          owner.emit(latest)
        }
        return
      }
      const latest = owner.store.get(fresh.id)
      if (!latest) {
        return
      }
      const { merge: _merge, ...unmerged } = latest
      owner.store.put({
        ...(accepted ? { ...latest, merge: { intoItemId: active.id, via: 'inject' } } : unmerged),
        updatedAt: owner.now().toISOString()
      })
      owner.emit(latest)
      if (!accepted) {
        // The turn just ended: the message waits for its own turn as before.
        owner.requestDrain(nativeChatQueueScopeKey(latest))
        return
      }
    }
  }
}
