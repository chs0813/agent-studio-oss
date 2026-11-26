import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

/**
 * The shared wake budget, seen by the private-message queue (cross-review findings, 2026-11-08):
 * - `canStart` only looks: a refused Agent-to-Agent request stays queued without blocking the
 *   user's own messages behind it in the same session;
 * - `start` charges once, right before the queue really sends, after the quota-hold check, so a
 *   paused or skipped request never spends budget.
 * Agent-to-Agent requests and replies are automatic; the user's own chat and passive notices
 * (which never start a turn) are not asked. Unset: every turn may start.
 */
export type NativeChatTurnAdmission = {
  canStart: (item: NativeChatQueueItem) => boolean
  start: (item: NativeChatQueueItem) => void
}

export const NATIVE_CHAT_TURN_RETRY_MS = 60_000

let admission: NativeChatTurnAdmission | null = null

export function setNativeChatTurnAdmission(next: NativeChatTurnAdmission | null): void {
  admission = next
}

function budgeted(item: NativeChatQueueItem): boolean {
  return (
    item.origin?.kind === 'agent_direct' &&
    item.origin.direction !== 'notice' &&
    item.operatorAdmitted !== true
  )
}

export function canStartNativeChatTurn(item: NativeChatQueueItem): boolean {
  if (!admission || !budgeted(item)) {
    return true
  }
  try {
    return admission.canStart(item)
  } catch {
    // An unreadable budget must not stop the queue.
    return true
  }
}

export function startNativeChatTurn(item: NativeChatQueueItem): void {
  if (admission && budgeted(item)) {
    try {
      admission.start(item)
    } catch {
      /* Counting is best effort; the send itself goes on. */
    }
  }
}
