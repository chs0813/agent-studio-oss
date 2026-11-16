import type { StudioExecutionResolution } from './studio-execution-review'
import type { NativeSessionBinding, NativeQuotaIdentity } from './native-session-adapter-types'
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

export type NativeChatQueueScope = { hostKey: 'local'; binding: NativeSessionBinding }

export type NativeQuotaRecoveryPreview = {
  items: { id: string; sessionId: string; managedAgentId?: string; text: string }[]
}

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
  cancellationSource?: 'operator' | 'workflow' | 'unknown'
  quotaIdentity?: NativeQuotaIdentity
  recoveryResolution?: StudioExecutionResolution
}

export type NativeChatQueueSnapshot = NativeChatQueueScope & {
  items: NativeChatQueueItem[]
  blockedReason?: 'external_working' | 'external_unknown' | 'folder_busy' | 'quota_exhausted'
  quotaResetAt?: string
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
}

export function nativeChatQueueBlockingItem(
  items: readonly NativeChatQueueItem[]
): NativeChatQueueItem | undefined {
  const retried = new Set(items.map((item) => item.retryOfItemId))
  return items.find(
    (item) =>
      ['dispatching', 'submitted', 'working', 'failed', 'unknown'].includes(item.status) &&
      !(
        (item.status === 'failed' || isQuotaInterruptedNativeChatItem(item)) &&
        retried.has(item.id)
      )
  )
}

/** A quota-refused retry retains the original message's place; ordinary retries stay at the end. */
export function nativeChatQuotaOrderedItems(
  items: readonly NativeChatQueueItem[]
): NativeChatQueueItem[] {
  const position = new Map<string, number>()
  const byId = new Map(items.map((item) => [item.id, item]))
  for (const [index, item] of items.entries()) {
    const parent = item.retryOfItemId ? byId.get(item.retryOfItemId) : undefined
    position.set(
      item.id,
      parent && (isQuotaRefusedNativeChatItem(parent) || isQuotaInterruptedNativeChatItem(parent))
        ? (position.get(parent.id) ?? index)
        : index
    )
  }
  return [...items].sort((left, right) => position.get(left.id)! - position.get(right.id)!)
}

export function nativeChatQuotaRecoverableItems(
  items: readonly NativeChatQueueItem[]
): NativeChatQueueItem[] {
  const retried = new Set(items.map((item) => item.retryOfItemId))
  return nativeChatQuotaOrderedItems(items).filter(
    (item) =>
      item.status === 'queued' ||
      ((isQuotaRefusedNativeChatItem(item) || isQuotaInterruptedNativeChatItem(item)) &&
        !retried.has(item.id))
  )
}

export function isQuotaRefusedNativeChatItem(item: NativeChatQueueItem): boolean {
  return (
    item.status === 'failed' &&
    item.errorCode === 'quota_exhausted' &&
    item.failureKind === 'not_sent'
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

export const QUOTA_CONTINUATION_TEXT =
  '继续刚才被额度中断的工作，保留已经完成的步骤，接着完成原任务。'

export function isQuotaInterruptedNativeChatItem(item: NativeChatQueueItem): boolean {
  return (
    item.status === 'unknown' &&
    item.errorCode === 'quota_exhausted' &&
    !!item.quotaIdentity &&
    !!item.turnId
  )
}

export const NATIVE_HISTORY_RETRY_NOTICE = '如已处理请忽略。\n'
export function nativeChatQueuePrompt(
  item: Pick<NativeChatQueueItem, 'text' | 'historyRetried' | 'notificationContext'>
): string {
  return (
    (item.historyRetried ? NATIVE_HISTORY_RETRY_NOTICE : '') +
    (item.notificationContext ? `${item.notificationContext.text}\n\n` : '') +
    item.text
  )
}
