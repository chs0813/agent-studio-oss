import type { RoomV2ActivityReason } from '../../shared/room-v2-activity-reason'
import type { RoomV2Delivery } from '../../shared/room-v2-types'

const REASONS: ReadonlyMap<string, RoomV2ActivityReason> = new Map([
  ['quota_exhausted', 'quota_exhausted'],
  // The provider's own refusal code, written verbatim by the delivery; not inferred from a neighbour.
  ['claude_rate_limit', 'quota_exhausted'],
  ['folder_busy', 'folder_busy'],
  ['grant_required', 'grant_required'],
  ['approval_pending', 'approval_pending'],
  ['room_native_tool_reconnect_required', 'permission_reconnect'],
  ['room_native_reply_persist_failed', 'persist_failed']
])

/** Never infer a provider/account quota failure from a neighbouring failed delivery. */
export function roomDeliveryReason(delivery: Pick<RoomV2Delivery, 'status' | 'reason'>): {
  reasonCode?: RoomV2ActivityReason
  reasonDetail?: string
} {
  if (!['held', 'unknown', 'failed'].includes(delivery.status)) {
    return {}
  }
  const fallback =
    delivery.status === 'held'
      ? 'delivery_held'
      : delivery.status === 'unknown'
        ? 'outcome_unknown'
        : 'delivery_failed'
  return {
    reasonCode: (delivery.reason ? REASONS.get(delivery.reason) : undefined) ?? fallback,
    ...(delivery.reason ? { reasonDetail: delivery.reason } : {})
  }
}
