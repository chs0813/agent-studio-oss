import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import { requireDirectMessageRoom } from './studio-direct-message-approval-room'
import type { StudioDirectMessageDependencies } from './studio-direct-message-types'

/**
 * Whether a new request from `from` to `to` waits for approval under the hourly per-pair cap.
 * A manager and its own unit's members are exempt; an unreadable organization keeps the cap.
 */
export function directMessageNeedsLimitApproval(
  deps: Pick<StudioDirectMessageDependencies, 'store' | 'limit' | 'exemptFromLimit'>,
  from: string,
  to: string,
  now: Date
): boolean {
  try {
    if (deps.exemptFromLimit?.(from, to)) {
      return false
    }
  } catch {
    // Fall through to the cap.
  }
  const since = new Date(now.getTime() - 3_600_000).toISOString()
  return deps.store.countPairSince(from, to, since) >= deps.limit()
}

/**
 * A request over the cap asks the operator once; it goes ahead only after approval. Returns the
 * row to deliver, or null while the decision is pending or after a decline.
 */
export function clearDirectMessageLimit(
  row: StudioDirectMessage,
  deps: Pick<StudioDirectMessageDependencies, 'approvals' | 'homeRoom'>,
  update: (row: StudioDirectMessage, patch: Partial<StudioDirectMessage>) => StudioDirectMessage
): StudioDirectMessage | null {
  if (row.errorCode === 'studio_dm_limit_approval' && !row.approval) {
    const roomId = requireDirectMessageRoom(row.roomId ?? deps.homeRoom(row.fromAgentId))
    const approval = deps.approvals.request(
      row.fromAgentId,
      roomId,
      {
        category: 'conversation',
        title: `增加私信往返：${row.fromName} → ${row.toName}`,
        detail: `本小时已达到私信上限。批准后仅投递这条私信及一次回信。\n${row.dmId}\n${row.text.slice(0, 3000)}`
      },
      row.dmId,
      [row.toAgentId]
    )
    row = update(row, { approval: { roomId, attentionId: approval.attentionId } })
  }
  if (!row.approval) {
    return row
  }
  const decision = deps.approvals.decision(row.approval.roomId, row.approval.attentionId)
  if (decision === 'decline') {
    update(row, { status: 'failed', errorCode: 'studio_dm_approval_declined' })
  }
  return decision && decision !== 'decline' ? row : null
}
