import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'

/** Whether the request reached the recipient's own session, judged from that session's history. */
export type DirectMessageDelivery = 'delivered' | 'absent' | 'unverifiable'

export const STUDIO_DM_REPLY_INTERRUPTED = 'studio_dm_reply_interrupted'
export const STUDIO_DM_WITHDRAWN = 'studio_dm_withdrawn'
export const STUDIO_DM_NOT_DELIVERED = 'studio_dm_not_delivered'
export const STUDIO_DM_DELIVERY_UNVERIFIABLE = 'studio_dm_delivery_unverifiable'

const textOf = (message: NativeChatMessage): string =>
  message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')

/**
 * Why: a queue item that ended "interrupted" or "failed" says nothing about whether the prompt
 * reached the recipient — a Claude turn stopped mid-reply has already written the request into its
 * transcript. The recipient's own history is the delivery receipt; absence counts only once its
 * session is idle, so a prompt still being written is not mistaken for a lost one.
 */
export async function readDirectMessageDelivery(
  adapter: Pick<NativeSessionAdapter, 'readHistory' | 'inspectExecutionState'> | undefined,
  item: NativeChatQueueItem,
  dmId: string
): Promise<DirectMessageDelivery> {
  if (item.turnId) {
    return 'delivered'
  }
  // A send booked as "not sent" is still checked: a provider may write the prompt and then
  // refuse the turn (Claude's usage limit does), and the recipient then has the request.
  const notSent = item.failureKind === 'not_sent'
  if (!adapter?.readHistory) {
    return notSent ? 'absent' : 'unverifiable'
  }
  try {
    const marker = `｜${dmId}】`
    const since = Date.parse(item.createdAt)
    const history = await adapter.readHistory(item.binding, Number.MAX_SAFE_INTEGER)
    if (!history) {
      return notSent ? 'absent' : 'unverifiable'
    }
    const found = history.some(
      (message) =>
        message.role === 'user' &&
        (message.timestamp === null || message.timestamp >= since - 60_000) &&
        textOf(message).includes(marker)
    )
    if (found) {
      return 'delivered'
    }
    if (notSent) {
      return 'absent'
    }
    const state = await adapter.inspectExecutionState?.(item.binding, item.turnId)
    return state === 'exited' ? 'absent' : 'unverifiable'
  } catch {
    return item.failureKind === 'not_sent' ? 'absent' : 'unverifiable'
  }
}

/** The ledger entry an ended (not completed) request settles to, from proven delivery. */
export function endedDirectMessagePatch(
  item: NativeChatQueueItem,
  delivery: DirectMessageDelivery
): Pick<StudioDirectMessage, 'status' | 'errorCode'> {
  if (delivery === 'delivered') {
    // Delivered but its turn stopped before answering: nothing was lost, there is just no reply.
    return { status: 'no_reply', errorCode: STUDIO_DM_REPLY_INTERRUPTED }
  }
  if (delivery === 'absent') {
    const withdrawn = item.status === 'cancelled' && item.cancellationSource === 'operator'
    // Keep the provider's reason (quota, missing folder…) when there is one; the status says "not received".
    return {
      status: 'failed',
      errorCode: withdrawn ? STUDIO_DM_WITHDRAWN : (item.errorCode ?? STUDIO_DM_NOT_DELIVERED)
    }
  }
  return { status: 'unknown', errorCode: STUDIO_DM_DELIVERY_UNVERIFIABLE }
}

/** What the sender is told; every outcome says whether the recipient has the message. */
export function directMessageNoticeText(row: StudioDirectMessage): string {
  const reason =
    row.errorCode && row.errorCode !== STUDIO_DM_NOT_DELIVERED ? `（${row.errorCode}）` : ''
  if (row.status === 'no_reply') {
    // Why: the stopped turn no longer holds the recipient's queue, so a follow-up is delivered at once.
    return '对方已收到这条私信并开始处理，但那一轮在回信前中断（出错或被停止），任务可能没有完成。不要重发原文，以免重复执行；需要结果时发一条简短的跟进私信让对方从中断处继续，跟进会直接送达。'
  }
  if (row.status === 'failed') {
    return row.errorCode === STUDIO_DM_WITHDRAWN
      ? '对方没有收到：用户在投递前撤下了这条私信。不要自动重发；确有需要先向用户确认。'
      : `对方没有收到这条私信${reason}。需要时可以重新发送。`
  }
  return `暂时无法确认对方是否收到这条私信${reason}。先核对对方会话或工单记录，再决定是否重发。`
}

/** History reads are not repeated on every queue change; an unverifiable one is retried later. */
export class DirectMessageDeliveryReads {
  private readonly results = new Map<string, { result: DirectMessageDelivery; recheckAt: number }>()

  constructor(
    private readonly readOnce: (
      item: NativeChatQueueItem,
      dmId: string
    ) => Promise<DirectMessageDelivery>,
    private readonly now: () => number
  ) {}

  async read(item: NativeChatQueueItem, dmId: string): Promise<DirectMessageDelivery> {
    const key = `${item.id}:${item.status}`
    const cached = this.results.get(key)
    if (cached && (cached.result !== 'unverifiable' || this.now() < cached.recheckAt)) {
      return cached.result
    }
    const result = await this.readOnce(item, dmId)
    this.results.set(key, { result, recheckAt: this.now() + 5 * 60_000 })
    return result
  }
}

/**
 * Settles a request whose queue item ended without a reply; false when it has not ended. An
 * `unknown` item is still owned by queue recovery (a completed one is forwarded later), so the
 * sender is not told anything that may turn out wrong.
 */
export async function settleEndedDirectMessage(
  row: StudioDirectMessage,
  item: NativeChatQueueItem,
  deps: {
    reads: DirectMessageDeliveryReads
    update: (row: StudioDirectMessage, patch: Partial<StudioDirectMessage>) => StudioDirectMessage
    notice: (row: StudioDirectMessage) => Promise<void>
    release: (item: NativeChatQueueItem) => void
  }
): Promise<boolean> {
  if (item.status === 'unknown') {
    deps.update(row, { status: 'unknown', errorCode: item.errorCode ?? 'studio_dm_unknown' })
    return true
  }
  if (!['failed', 'cancelled', 'interrupted'].includes(item.status)) {
    return false
  }
  if (item.status === 'interrupted' && item.steerResume) {
    // Studio stopped it only to add a supplement; the same item is sent again and replies then.
    return false
  }
  const patch = endedDirectMessagePatch(item, await deps.reads.read(item, row.dmId))
  // A changed verdict (e.g. unverifiable, then proven delivered) is told to the sender again.
  const settled = deps.update(
    row,
    patch.errorCode === row.errorCode ? patch : { ...patch, noticeItemId: null }
  )
  try {
    await deps.notice(settled)
  } finally {
    deps.release(item)
  }
  return true
}
