import { createHash } from 'node:crypto'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { failedAttentionDelivery } from '../room-v2/room-v2-delivery-failure-policy'

/** Success in another Room or before the fault is not evidence that this delivery recovered. */
export function settleRoomFaultAlerts(repository: RoomV2Repository, success: RoomV2Delivery): void {
  if (success.status !== 'completed') {
    return
  }
  for (const attention of repository.listAttentionItems(success.roomId, 'open')) {
    if (
      attention.category !== 'delivery_failed' ||
      Date.parse(success.updatedAt) <= Date.parse(attention.createdAt)
    ) {
      continue
    }
    const failed = failedAttentionDelivery(repository, attention)
    if (!failed || failed.agentId !== success.agentId) {
      continue
    }
    const id = `fault-resolved-${createHash('sha256').update(attention.id).digest('hex').slice(0, 32)}`
    const prior = repository.getEventById(success.roomId, id)
    repository.appendEvent(
      prior ?? {
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: success.roomId,
        type: 'system',
        actor: { kind: 'system', id: 'studio-fault-forward' },
        correlationId: attention.id,
        body: `投递告警 ${attention.id} 已自动关闭；同一成员 ${success.agentId} 在本群投递成功。\n回执：${success.id}；时间：${success.updatedAt}。`,
        createdAt: success.updatedAt
      }
    )
    repository.putAttentionItem({ ...attention, status: 'resolved', updatedAt: success.updatedAt })
  }
}
