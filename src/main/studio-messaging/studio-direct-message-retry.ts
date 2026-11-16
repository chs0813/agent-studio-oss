import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { StudioDirectMessageHost } from './studio-direct-message-host'
import {
  deliveryFailureRetryDelay,
  isTemporaryNativeDeliveryFailure
} from '../room-v2/room-v2-delivery-failure-policy'

/** Retry the original proven-unsent item; native execution and quota remain with their owners. */
export async function retryUnsentDirectMessage(
  row: StudioDirectMessage,
  item: NativeChatQueueItem,
  deps: {
    host: Pick<StudioDirectMessageHost, 'retry'>
    update: (row: StudioDirectMessage, patch: Partial<StudioDirectMessage>) => StudioDirectMessage
    now: number
  }
) {
  if (
    item.status !== 'failed' ||
    item.failureKind !== 'not_sent' ||
    !isTemporaryNativeDeliveryFailure(item.errorCode)
  ) {
    return false
  }
  const count = row.retry?.count ?? 0
  const delay = deliveryFailureRetryDelay(count)
  if (delay === undefined) {
    return false
  }
  const dueAt = row.retry?.dueAt ?? new Date(Date.parse(item.updatedAt) + delay).toISOString()
  if (deps.now < Date.parse(dueAt)) {
    if (row.status !== 'queued' || row.retry?.dueAt !== dueAt) {
      deps.update(row, {
        status: 'queued',
        errorCode: item.errorCode ?? null,
        retry: { count, dueAt }
      })
    }
    return true
  }
  deps.update(row, { status: 'queued', errorCode: null, retry: { count: count + 1, dueAt: null } })
  deps.host.retry(item)
  return true
}
