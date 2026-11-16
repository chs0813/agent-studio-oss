import { supersedesDiscussionSummary } from './studio-discussion'
import {
  DECISION_MEMO_APPROVED_PREFIX,
  parseDecisionMemo,
  type DecisionMemo
} from './studio-decision-memo'
import type { RoomV2Event } from './room-v2-types'

export type RoomDecisionMemoView = {
  memo: DecisionMemo
  approved: boolean
  /** Who approved: the operator, or the think tank on its own for routine decisions. */
  approvedBy: 'operator' | 'think_tank' | 'superior' | null
  superseded?: boolean
}

/**
 * The decision memos among loaded events: a moderator's reply to the memo request Studio opened
 * when a discussion ended, keyed by the reply's id. Replies to anything else are plain messages,
 * even if they happen to contain a memo block.
 */
export function roomDecisionMemos(
  events: readonly RoomV2Event[]
): ReadonlyMap<string, RoomDecisionMemoView> {
  const byId = new Map(events.map((event) => [event.id, event]))
  const approved = new Map(
    events.flatMap((event) =>
      event.type === 'system' && event.body?.startsWith(DECISION_MEMO_APPROVED_PREFIX)
        ? [
            [
              event.body.slice(DECISION_MEMO_APPROVED_PREFIX.length),
              event.actor.kind === 'operator'
                ? ('operator' as const)
                : event.discussionDecision
                  ? ('superior' as const)
                  : ('think_tank' as const)
            ] as const
          ]
        : []
    )
  )
  const memos = new Map<string, RoomDecisionMemoView>()
  for (const event of events) {
    const request = event.causationId ? byId.get(event.causationId) : undefined
    const memo =
      event.type === 'message' &&
      event.actor.kind === 'agent' &&
      request?.sourceRef?.kind === 'discussion_summary' &&
      request.targetAgentIds?.includes(event.actor.id)
        ? parseDecisionMemo(event.body)
        : null
    if (memo) {
      memos.set(event.id, {
        memo,
        ...(request && events.some((later) => supersedesDiscussionSummary(request, later))
          ? { superseded: true }
          : {}),
        approved: approved.has(event.id),
        approvedBy: approved.get(event.id) ?? null
      })
    }
  }
  return memos
}
