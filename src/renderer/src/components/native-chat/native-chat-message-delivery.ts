import { appendDirectReplyDelivery } from './native-chat-direct-reply-delivery'
import { nativeChatPassiveWindowStart } from './native-chat-passive-window'
// Pure projection of the main-owned message queue into the conversation: every message
// that has not yet settled into the transcript is drawn as the person's own bubble, with
// one status line under it. Kept apart from React so the rules are unit-testable.

import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  nativeChatQueueBlockingItem,
  nativeChatQueueNeedsReview,
  type NativeChatQueueItem,
  type NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import { stripStudioPromptDecorations } from '../../../../shared/studio-prompt-decorations'

export type NativeChatDeliveryState =
  | 'waiting'
  | 'sending'
  | 'sent'
  | 'checking'
  | 'failed'
  | 'maybe_sent'

export type NativeChatDeliveryAction = 'resend' | 'edit' | 'delete' | 'continue' | 'steer'

/** Why a message is where it is. Codes are translated by the status line. */
export type NativeChatDeliveryReason =
  | 'blocked_by_failure'
  | 'external_working'
  | 'external_unknown'
  | 'folder_busy'
  | 'quota_exhausted'
  | 'execution_failed'
  | 'not_sent'
  | 'active_writer'
  | 'model_unsupported'
  | 'permission_reconnect'
  | 'model_unverified'
  | 'launch_not_delivered'
  | 'working_folder_missing'
  | 'model_unavailable'
  | 'compacting'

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

const ERROR_REASONS: Record<string, NativeChatDeliveryReason> = {
  codex_session_active_writer: 'active_writer',
  grok_model_switch_unsupported: 'model_unsupported',
  native_tool_reconnect_required: 'permission_reconnect',
  grok_model_binding_unverifiable: 'model_unverified',
  native_working_folder_missing: 'working_folder_missing'
}

/**
 * Provider texts that arrive as free text, not codes. Why a pattern: Claude reports a model the
 * account's plan does not include (such as Fable needing usage credits) only in its error text.
 */
export function nativeChatProviderTextReason(text: string): NativeChatDeliveryReason | undefined {
  return /usage credits|not available on your plan|does not have access to (this )?model/i.test(
    text
  )
    ? 'model_unavailable'
    : undefined
}

/** Errors a plain resend cannot fix; the person edits, deletes or starts a new session. */
const NOT_RESENDABLE = new Set([
  'grok_model_switch_unsupported',
  'grok_model_binding_unverifiable',
  'native_tool_reconnect_required'
])

/** How far before the queue's own clock a transcript row may be stamped and still be it. */
const TRANSCRIPT_CLOCK_SLACK_MS = 5_000

export function nativeChatQueueMessageId(itemId: string): string {
  return `${QUEUE_MESSAGE_PREFIX}${itemId}`
}

export function isNativeChatQueueMessageId(id: string): boolean {
  return id.startsWith(QUEUE_MESSAGE_PREFIX)
}

function userText(message: NativeChatMessage): string {
  return stripStudioPromptDecorations(
    message.blocks
      .map((block) => (block.type === 'text' && !block.presentation ? block.text : ''))
      .join('')
  ).trim()
}

/** A sent message stops needing its own bubble once the transcript carries it. */
function isQueueUserMessage(item: NativeChatQueueItem, message: NativeChatMessage): boolean {
  if (message.role !== 'user') {
    return false
  }
  if (item.turnId && message.turnId) {
    return item.turnId === message.turnId
  }
  const since = Date.parse(item.createdAt) - TRANSCRIPT_CLOCK_SLACK_MS
  return (
    (message.timestamp === null || Number.isNaN(since) || message.timestamp >= since) &&
    userText(message) === item.text.trim()
  )
}

function itemDelivery(
  item: NativeChatQueueItem,
  snapshot: NativeChatQueueSnapshot,
  blockedByFailure: boolean,
  check: NativeChatDeliveryCheck | undefined
): NativeChatMessageDelivery {
  const itemId = item.id
  if (nativeChatQueueNeedsReview(item)) {
    return check === 'uncertain'
      ? { state: 'maybe_sent', actions: ['resend', 'edit', 'delete'], itemId }
      : { state: 'checking', actions: [], itemId }
  }
  if (item.status === 'failed') {
    const code = item.errorCode ?? ''
    if (code === 'quota_exhausted' && item.failureKind === 'not_sent') {
      return { state: 'waiting', reason: 'quota_exhausted', actions: ['edit', 'delete'], itemId }
    }
    const executed = item.failureKind === 'execution' || (!item.failureKind && !!item.turnId)
    const known = ERROR_REASONS[code] ?? nativeChatProviderTextReason(code)
    const reason = known ?? (executed ? 'execution_failed' : 'not_sent')
    return {
      state: 'failed',
      reason,
      ...(known || !code ? {} : { detail: code }),
      actions: NOT_RESENDABLE.has(code) ? ['edit', 'delete'] : ['resend', 'edit', 'delete'],
      ...(executed ? { resendRepeatsSideEffects: true } : {}),
      itemId
    }
  }
  if (item.status === 'dispatching') {
    return item.preparation === 'compacting'
      ? { state: 'sending', reason: 'compacting', actions: [], itemId }
      : { state: 'sending', actions: [], itemId }
  }
  if (item.status === 'submitted' || item.status === 'working') {
    return { state: 'sent', actions: [], itemId }
  }
  const reason: NativeChatDeliveryReason | undefined =
    snapshot.blockedReason === 'quota_exhausted'
      ? 'quota_exhausted'
      : blockedByFailure
        ? 'blocked_by_failure'
        : snapshot.blockedReason
  return {
    state: 'waiting',
    ...(reason ? { reason } : {}),
    actions:
      reason === 'external_unknown'
        ? ['continue', 'edit', 'delete']
        : // Steer stops this chat's own reply; it cannot free a folder another Agent holds.
          reason === 'blocked_by_failure' ||
            reason === 'folder_busy' ||
            reason === 'quota_exhausted'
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
  olderHistory = false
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
  const passiveStart = nativeChatPassiveWindowStart(transcript, olderHistory)
  const messages = snapshot.items.flatMap((item) => {
    const passive =
      item.status === 'completed' &&
      (item.notificationOnly ||
        (item.origin?.kind === 'agent_direct' && item.origin.direction !== 'request'))
    if (
      (!passive && ['completed', 'cancelled', 'interrupted'].includes(item.status)) ||
      replaced.has(item.id) ||
      (passive && Date.parse(item.createdAt) < passiveStart)
    ) {
      return []
    }
    if (
      (item.status === 'submitted' || item.status === 'working') &&
      transcript.some((message) => isQueueUserMessage(item, message))
    ) {
      return []
    }
    const id = nativeChatQueueMessageId(item.id)
    const itemState: NativeChatMessageDelivery = {
      ...(passive
        ? { state: 'sent', actions: [] }
        : itemDelivery(item, snapshot, blockedByFailure, checks.get(item.id))),
      ...(item.origin ? { origin: item.origin } : {})
    }
    const images = (item.attachments ?? []).flatMap((attachment) =>
      attachment.kind === 'image' ? [{ type: 'image-ref' as const, path: attachment.path }] : []
    )
    if (itemState.state === 'waiting') {
      queued.push({ id, text: item.text, imageCount: images.length, delivery: itemState })
      return []
    }
    delivery.set(id, itemState)
    const created = Date.parse(item.createdAt)
    const stamped = Number.isNaN(created) ? Date.now() : created
    const actionable = ['failed', 'maybe_sent', 'checking'].includes(itemState.state)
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
    [...next.values()].some((entry) => entry.state === 'failed' || entry.state === 'maybe_sent')
  ) {
    return next
  }
  const lastUser = messages.findLast((message) => message.role === 'user')
  if (lastUser && !next.has(lastUser.id)) {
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
