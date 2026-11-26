import type { StudioExecutionResolution } from './studio-execution-review'
import type { NativeSessionBinding } from './native-session-adapter-types'
import type { NativeSessionAttachment } from './native-session-attachments'
import type { ArtifactRef } from './agent-studio/collaboration-kernel-types'
import { z } from 'zod'
import type { StudioDirectMessageOrigin } from './studio-direct-message'

const easelReportPath = z
  .string()
  .regex(
    /^outputs\/(?!\.{1,2}\/)[^/\\]+\/(?:ingest|transcribe|scenes|design-table|scaffold|build|verify|preview|render|deliver)\/(?:attempts\/native-chat-queue-[a-f0-9]{64}\/)?stage-report\.json$/
  )
const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const NativeChatEaselRetrySchema = z
  .object({
    parentTurnId: z.string().min(1),
    parentTextSha256: sha256,
    textSha256: sha256,
    reportSha256: sha256,
    baseReportPath: easelReportPath,
    failedReportPath: easelReportPath,
    attemptReportPath: easelReportPath
  })
  .strict()
export type NativeChatEaselRetry = z.infer<typeof NativeChatEaselRetrySchema>

export type NativeChatQueueStatus =
  | 'queued'
  | 'dispatching'
  | 'submitted'
  | 'working'
  | 'completed'
  | 'interrupted'
  | 'failed'
  | 'cancelled'
  | 'unknown'

/** Handed to the provider or on its way: one rule for the dispatcher, the header and every chat view. */
export const NATIVE_CHAT_QUEUE_ACTIVE_STATUSES: readonly NativeChatQueueStatus[] = [
  'dispatching',
  'submitted',
  'working'
]

export function isActiveNativeChatQueueStatus(status: NativeChatQueueStatus): boolean {
  return NATIVE_CHAT_QUEUE_ACTIVE_STATUSES.includes(status)
}

export type NativeChatQueueScope = { hostKey: 'local'; binding: NativeSessionBinding }

export function nativeChatQueueScopeKey(scope: NativeChatQueueScope): string {
  return JSON.stringify([
    scope.hostKey,
    scope.binding.agent,
    scope.binding.agentInstanceId ?? null,
    scope.binding.sessionId
  ])
}

/** Read-only projection of the original private-message record; never persisted in this queue. */
export type NativeDirectReplyDelivery = {
  targetName: string
  state: 'waiting' | 'sent' | 'failed' | 'unknown'
  errorCode?: string
}

export type NativeChatQueueItem = NativeChatQueueScope & {
  directReply?: NativeDirectReplyDelivery
  id: string
  idempotencyKey: string
  text: string
  /** Main-owned provenance; never accepted from a renderer send request. */
  origin?: StudioDirectMessageOrigin
  notificationOnly?: true
  /** Frozen notice context consumed by a requested turn; notices never start turns themselves. */
  notificationContext?: { itemIds: string[]; text: string }
  attachments?: readonly NativeSessionAttachment[]
  status: NativeChatQueueStatus
  /** Set while a dispatching prompt waits for the session to be compacted before it is sent. */
  preparation?: 'compacting'
  createdAt: string
  updatedAt: string
  /** Local receipt clock for new turn-scoped evidence; polling/replay never advances it. */
  lastProgressAt?: string
  lastProgressKey?: string
  lastProgressSourceAt?: number
  awaitingApproval?: boolean
  turnId?: string
  /** Original adapter-verified final; never a session-scoped push frame. */
  finalMessageId?: string
  artifactRefs?: readonly ArtifactRef[]
  failureKind?: 'not_sent' | 'execution'
  retryOfItemId?: string
  /** One history-proven absence may resubmit this original item, never a second time. */
  historyRetried?: true
  unknownSince?: string
  /** Main-owned proof for one failed source-video stage; never an external retry option. */
  easelRetry?: NativeChatEaselRetry
  errorCode?: string
  /** The provider's own words when no code describes the failure, trimmed to one short line. */
  errorDetail?: string
  cancellationSource?: 'operator' | 'workflow' | 'unknown'
  /** The person chose to send this now (Steer); an automatic-turn budget no longer holds it. */
  operatorAdmitted?: true
  /** Main-owned: typed by the person in this chat (not a private message or workflow request). */
  operatorSent?: true
  /**
   * Delivered as part of another item's turn instead of a turn of its own: written into that
   * running turn (`inject`), or sent along when that turn was stopped and resent (`resume`).
   * `pending` is set before the provider call, so a lost acknowledgment is never resent.
   */
  merge?: { intoItemId: string; via: 'inject' | 'resume'; pending?: true }
  /** Waits for this running item's current command to end, then goes into the same turn. */
  steerWaitingFor?: string
  /** Set just before Studio stops this item's turn to resend it with the waiting supplements. */
  steerResume?: { itemIds: string[]; finished: string[]; running: string[] }
  /** Text around this item when its stopped turn is resent: a reminder before, supplements after. */
  resumeContext?: { itemIds: string[]; before: string; after: string }
  /** Reminder for a message that stopped the reply in progress (manual "stop and send"). */
  interruptNotice?: string
  recoveryResolution?: StudioExecutionResolution
}

export type NativeChatQueueSnapshot = NativeChatQueueScope & {
  items: NativeChatQueueItem[]
  blockedReason?: 'external_working' | 'external_unknown' | 'folder_busy'
  /** Who is writing in this chat's working folder while it waits (`folder_busy`). */
  folderHolder?: {
    agent: string
    /** Missing on older hosts; unknown keeps the directory reserved pending owner evidence. */
    state?: 'working' | 'unknown'
    managedAgentId?: string
    sessionId: string
    cwd?: string
    /** When the owner queue/external state was recorded; not a provider start time. */
    since: string
  }
  /** When the external state was observed, not proof of the last execution activity. */
  blockedSince?: string
  /** Queued Agent-to-Agent requests and replies the wake budget or quota reserve is holding back. */
  wakeHeldItemIds?: string[]
}

/**
 * Never starts a turn: failure notices and system notifications ride along with the next turn.
 * Why replies are not here (user report, 2026-11-17): a passive reply sat unread until the
 * person happened to message the sender, so replies now wake the sender like requests do.
 */
export function isPassiveNativeChatInput(
  item: Pick<NativeChatQueueItem, 'notificationOnly' | 'origin'>
): boolean {
  return (
    !!item.notificationOnly ||
    (item.origin?.kind === 'agent_direct' && item.origin.direction === 'notice')
  )
}

/** A completed notification that never ran, including replies admitted before they woke. */
export function isPassiveNativeChatNotice(item: NativeChatQueueItem): boolean {
  return (
    item.status === 'completed' &&
    (isPassiveNativeChatInput(item) ||
      (item.origin?.kind === 'agent_direct' && item.origin.direction === 'reply' && !item.turnId))
  )
}

export function nativeChatQueueBlockingItem(
  items: readonly NativeChatQueueItem[]
): NativeChatQueueItem | undefined {
  const retried = new Set(items.map((item) => item.retryOfItemId))
  return items.find(
    (item) =>
      ['dispatching', 'submitted', 'working', 'failed', 'unknown'].includes(item.status) &&
      !(item.status === 'failed' && retried.has(item.id)) &&
      // The provider already said the limit was reached; the next message simply tries again.
      !(item.status === 'failed' && item.errorCode === 'quota_exhausted') &&
      // The agent ran this turn and it ended with an error: the session is idle again and the
      // next message is how anyone continues it. Holding the queue would also hold that follow-up.
      !(item.status === 'failed' && nativeChatQueueFailureKind(item) === 'execution')
  )
}

/** These legacy errors were generated by the queue before any provider send. */
export function nativeChatQueueFailureKind(
  item: NativeChatQueueItem
): NativeChatQueueItem['failureKind'] {
  if (item.status !== 'failed') {
    return undefined
  }
  if (item.failureKind) {
    return item.failureKind
  }
  if (item.turnId) {
    return 'execution'
  }
  return [
    'native_chat_queue_provider_unavailable',
    'native_chat_attachment_provider_unsupported'
  ].includes(item.errorCode ?? '')
    ? 'not_sent'
    : undefined
}

export function nativeChatQueueNeedsReview(item: NativeChatQueueItem | null): boolean {
  return (
    item?.status === 'unknown' || (item?.status === 'failed' && !item.failureKind && !item.turnId)
  )
}

export const NATIVE_HISTORY_RETRY_NOTICE = '如已处理请忽略。\n'
export function nativeChatQueuePrompt(
  item: Pick<
    NativeChatQueueItem,
    'text' | 'historyRetried' | 'notificationContext' | 'resumeContext' | 'interruptNotice'
  >
): string {
  return (
    (item.historyRetried ? NATIVE_HISTORY_RETRY_NOTICE : '') +
    (item.interruptNotice ? `${item.interruptNotice}\n\n` : '') +
    (item.resumeContext?.before ? `${item.resumeContext.before}\n\n` : '') +
    (item.notificationContext ? `${item.notificationContext.text}\n\n` : '') +
    item.text +
    (item.resumeContext?.after ? `\n\n${item.resumeContext.after}` : '')
  )
}
