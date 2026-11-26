import { appendDirectReplyDelivery } from './native-chat-direct-reply-delivery'
import { nativeChatHiddenPassiveNotices } from './native-chat-passive-window'
// Pure projection of the main-owned message queue into the conversation: every message
// that has not yet settled into the transcript is drawn as the person's own bubble, with
// one status line under it. Kept apart from React so the rules are unit-testable.

import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  isPassiveNativeChatNotice,
  nativeChatQueueBlockingItem,
  nativeChatQueueNeedsReview,
  type NativeChatQueueItem,
  type NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import { mergedQueueDelivery } from './native-chat-merged-delivery'
import {
  failedQueueItemDelivery,
  nativeChatProviderTextReason
} from './native-chat-failed-delivery'
import {
  isNativeChatQueueItemInFlight,
  isQueueUserMessage
} from './native-chat-queue-transcript-match'

export type NativeChatDeliveryState =
  | 'waiting'
  | 'sending'
  | 'sent'
  | 'checking'
  | 'failed'
  /** The agent received it and ran, then the turn ended with an error before finishing. */
  | 'interrupted'
  | 'maybe_sent'

export type NativeChatDeliveryAction =
  | 'resend'
  | 'edit'
  | 'delete'
  | 'continue'
  | 'steer'
  /** Drafts a "carry on from where it stopped" message in the same session. */
  | 'follow_up'

/** Why a message is where it is. Codes are translated by the status line. */
export type NativeChatDeliveryReason =
  | 'blocked_by_failure'
  | 'external_working'
  | 'external_unknown'
  | 'folder_busy'
  | 'quota_exhausted'
  | 'provider_auth_failed'
  | 'execution_failed'
  | 'not_sent'
  | 'active_writer'
  | 'model_unsupported'
  | 'permission_reconnect'
  | 'model_unverified'
  | 'launch_not_delivered'
  | 'working_folder_missing'
  | 'model_unavailable'
  | 'quota_stopped'
  | 'compacting'
  | 'wake_reserve'

export type NativeChatMessageDelivery = {
  origin?: NativeChatQueueItem['origin']
  directReply?: NativeChatQueueItem['directReply']
  state: NativeChatDeliveryState
  reason?: NativeChatDeliveryReason
  /** Provider or transport text shown as-is when no code describes it. */
  detail?: string
  actions: readonly NativeChatDeliveryAction[]
  /** A resend that runs a request the agent may already have acted on. */
  resendRepeatsSideEffects?: boolean
  /** The queue item behind this bubble; absent for transcript-owned rows. */
  itemId?: string
}

/** A message still waiting its turn, drawn above the composer instead of in the conversation. */
export type NativeChatQueuedEntry = {
  id: string
  text: string
  imageCount: number
  delivery: NativeChatMessageDelivery
}

/** Outcome of the silent history check for a message whose send result is unknown. */
export type NativeChatDeliveryCheck = 'checking' | 'uncertain'

const QUEUE_MESSAGE_PREFIX = 'queue:'

export function nativeChatQueueMessageId(itemId: string): string {
  return `${QUEUE_MESSAGE_PREFIX}${itemId}`
}

export function isNativeChatQueueMessageId(id: string): boolean {
  return id.startsWith(QUEUE_MESSAGE_PREFIX)
}

function itemDelivery(
  item: NativeChatQueueItem,
  snapshot: NativeChatQueueSnapshot,
  blockedByFailure: boolean,
  check: NativeChatDeliveryCheck | undefined,
  received: boolean
): NativeChatMessageDelivery {
  const delivery = queueItemDelivery(item, snapshot, blockedByFailure, check, received)
  // Why: editing re-sends a private message as plain chat, so its reply never reaches the
  // sender; 立即发送 (steer) and delete keep the private-message origin intact.
  return item.origin?.kind === 'agent_direct' && item.origin.direction === 'request'
    ? { ...delivery, actions: delivery.actions.filter((action) => action !== 'edit') }
    : delivery
}

function queueItemDelivery(
  item: NativeChatQueueItem,
  snapshot: NativeChatQueueSnapshot,
  blockedByFailure: boolean,
  check: NativeChatDeliveryCheck | undefined,
  received: boolean
): NativeChatMessageDelivery {
  const itemId = item.id
  if (nativeChatQueueNeedsReview(item)) {
    return check === 'uncertain'
      ? { state: 'maybe_sent', actions: ['resend', 'edit', 'delete'], itemId }
      : { state: 'checking', actions: [], itemId }
  }
  if (item.status === 'failed') {
    return failedQueueItemDelivery(item, received)
  }
  if (item.status === 'dispatching') {
    return item.preparation === 'compacting'
      ? { state: 'sending', reason: 'compacting', actions: [], itemId }
      : { state: 'sending', actions: [], itemId }
  }
  if (item.status === 'submitted' || item.status === 'working') {
    return { state: 'sent', actions: [], itemId }
  }
  const merged = mergedQueueDelivery(item, itemId)
  if (merged) {
    return merged
  }
  const reason: NativeChatDeliveryReason | undefined = blockedByFailure
    ? 'blocked_by_failure'
    : (snapshot.blockedReason ??
      (snapshot.wakeHeldItemIds?.includes(itemId) ? 'wake_reserve' : undefined))
  return {
    state: 'waiting',
    ...(reason ? { reason } : {}),
    actions:
      reason === 'external_unknown'
        ? ['continue', 'edit', 'delete']
        : // Steer stops this chat's own reply; it cannot free a folder another Agent holds.
          reason === 'blocked_by_failure' || reason === 'folder_busy'
          ? ['edit', 'delete']
          : ['steer', 'edit', 'delete'],
    itemId
  }
}

/**
 * Queue items that still need the person's eyes: waiting ones go above the composer, the
 * rest become user bubbles with a status each. Settled items, replaced failures and sent
 * messages the transcript already shows are left to the transcript itself.
 */
export function projectNativeChatQueueDelivery(
  snapshot: NativeChatQueueSnapshot | null,
  transcript: readonly NativeChatMessage[],
  checks: ReadonlyMap<string, NativeChatDeliveryCheck>,
  olderHistory = false,
  /** Sent items whose prompt history beyond the loaded window already holds. */
  inOlderHistory: ReadonlySet<string> = new Set()
): {
  messages: NativeChatMessage[]
  delivery: Map<string, NativeChatMessageDelivery>
  queued: NativeChatQueuedEntry[]
} {
  const delivery = new Map<string, NativeChatMessageDelivery>()
  const queued: NativeChatQueuedEntry[] = []
  if (!snapshot) {
    return { messages: [], delivery, queued }
  }
  const replaced = new Set(snapshot.items.map((item) => item.retryOfItemId).filter(Boolean))
  for (const item of snapshot.items) {
    if (!item.origin || !item.turnId) {
      continue
    }
    for (const message of transcript) {
      if (isQueueUserMessage(item, message)) {
        delivery.set(message.id, { state: 'sent', actions: [], origin: item.origin })
      }
    }
  }
  appendDirectReplyDelivery(delivery, snapshot.items, transcript)
  const blockedByFailure = nativeChatQueueBlockingItem(snapshot.items)?.status === 'failed'
  // A bubble that still needs the person's decision follows the conversation; stamped with its
  // creation time it would sort back into history the transcript has long moved past.
  const transcriptEnd = transcript.reduce(
    (latest, message) => Math.max(latest, message.timestamp ?? Number.NEGATIVE_INFINITY),
    Number.NEGATIVE_INFINITY
  )
  const hiddenPassive = nativeChatHiddenPassiveNotices(snapshot.items, transcript, olderHistory)
  const messages = snapshot.items.flatMap((item) => {
    const passive = isPassiveNativeChatNotice(item)
    if (
      (!passive && ['completed', 'cancelled', 'interrupted'].includes(item.status)) ||
      replaced.has(item.id) ||
      (passive && hiddenPassive.has(item.id))
    ) {
      return []
    }
    if (
      isNativeChatQueueItemInFlight(item) &&
      (inOlderHistory.has(item.id) ||
        transcript.some((message) => isQueueUserMessage(item, message)))
    ) {
      return []
    }
    // A failed send whose prompt the agent's history shows was received after all; its status
    // goes on that prompt, in place, instead of a second "not sent" copy below its own output.
    const shown =
      item.status === 'failed'
        ? transcript.find((message) => isQueueUserMessage(item, message))
        : undefined
    const received = Boolean(shown) || (item.status === 'failed' && inOlderHistory.has(item.id))
    const id = nativeChatQueueMessageId(item.id)
    const itemState: NativeChatMessageDelivery = {
      ...(passive
        ? { state: 'sent', actions: [] }
        : itemDelivery(item, snapshot, blockedByFailure, checks.get(item.id), received)),
      ...(item.origin ? { origin: item.origin } : {})
    }
    const images = (item.attachments ?? []).flatMap((attachment) =>
      attachment.kind === 'image' ? [{ type: 'image-ref' as const, path: attachment.path }] : []
    )
    if (itemState.state === 'waiting') {
      queued.push({ id, text: item.text, imageCount: images.length, delivery: itemState })
      return []
    }
    if (shown) {
      delivery.set(shown.id, itemState)
      return []
    }
    delivery.set(id, itemState)
    const created = Date.parse(item.createdAt)
    const stamped = Number.isNaN(created) ? Date.now() : created
    const actionable = ['failed', 'interrupted', 'maybe_sent', 'checking'].includes(itemState.state)
    return [
      {
        id,
        role: 'user' as const,
        blocks: [
          ...images,
          ...(item.text.trim() ? [{ type: 'text' as const, text: item.text }] : [])
        ],
        timestamp: actionable ? Math.max(stamped, transcriptEnd + 1) : stamped,
        source: 'scrape' as const
      }
    ]
  })
  return { messages, delivery, queued }
}

/**
 * Adds the statuses the queue does not own: a launch prompt that never reached the terminal,
 * and a turn-level error the transport reported, shown on the last message the person sent.
 */
export function withTranscriptDelivery(
  delivery: Map<string, NativeChatMessageDelivery>,
  messages: readonly NativeChatMessage[],
  failedLaunchPromptIds: ReadonlySet<string> | undefined,
  turnError: string | null | undefined
): Map<string, NativeChatMessageDelivery> {
  if (!turnError && !failedLaunchPromptIds?.size) {
    return delivery
  }
  const next = new Map(delivery)
  failedLaunchPromptIds?.forEach((id) =>
    next.set(id, { state: 'failed', reason: 'launch_not_delivered', actions: [] })
  )
  if (!turnError) {
    return next
  }
  // The queue's own failure already explains itself on its bubble.
  if (
    [...next.values()].some((entry) =>
      ['failed', 'interrupted', 'maybe_sent'].includes(entry.state)
    )
  ) {
    return next
  }
  const lastUserIndex = messages.findLastIndex((message) => message.role === 'user')
  const lastUser = messages[lastUserIndex]
  if (lastUser && !next.has(lastUser.id)) {
    // Why: a turn that already answered (e.g. stopped later by the 5-hour limit) was delivered;
    // calling it "not sent" made people resend work the Agent had done.
    if (messages.slice(lastUserIndex + 1).some((message) => message.role === 'assistant')) {
      next.set(lastUser.id, { state: 'sent', detail: turnError, actions: [] })
      return next
    }
    const reason = nativeChatProviderTextReason(turnError)
    next.set(
      lastUser.id,
      reason
        ? { state: 'failed', reason, actions: [] }
        : { state: 'failed', detail: turnError, actions: [] }
    )
  }
  return next
}
