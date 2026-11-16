import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { RoomV2Delivery, RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import type { WakeRequest, WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomNativeDeliveryDependencies } from './room-v2-native-delivery-types'
import {
  roomNativeTurnText,
  ROOM_CONTEXT_MESSAGE_LIMIT,
  ROOM_CONTEXT_TEXT_LIMIT
} from './room-v2-native-turn-text'
import {
  stable,
  deliveryRecord,
  wakeRequest,
  requireStoredAddressedEvent,
  recordUndeliveredRoomMessage
} from './room-v2-native-delivery-records'
import {
  quotaRetryRequest,
  quotaContinuationText,
  roomHistoryRetryNotice
} from './room-v2-delivery-attempt'

export function roomNativeDeliveryText(
  deps: Pick<RoomNativeDeliveryDependencies, 'repository' | 'describeAgent' | 'describePeers'>,
  event: RoomV2Event,
  request: WakeRequest,
  binding?: NativeSessionBinding
): string {
  const { repository, describeAgent, describePeers } = deps
  const delivery = repository.getDeliveryById(stable('room-delivery', request.wakeId))
  const messages = delivery?.batchMemberIds
    ?.map((id) => {
      const member = repository.getDeliveryById(id)
      const message = member && repository.getEventById(event.roomId, member.eventId)
      if (!message?.body) {
        throw new Error('room_delivery_batch_message_missing')
      }
      return message
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.sequence - b.sequence)
  const shown = messages?.slice(-ROOM_CONTEXT_MESSAGE_LIMIT)
  const omitted = (messages?.length ?? 0) - (shown?.length ?? 0)
  const overflow = omitted
    ? `另有 ${omitted} 条未读，请到群里查看（最早消息 id：${messages![0].id}）\n`
    : ''
  const body = shown
    ?.map((message) => {
      const sender =
        message.actor.kind === 'agent'
          ? (describeAgent?.(message.actor.id) ?? message.actor.id)
          : message.actor.id
      const text = message.body!
      return `[${message.createdAt} · ${sender}]\n${text.length > ROOM_CONTEXT_TEXT_LIMIT ? `${text.slice(0, ROOM_CONTEXT_TEXT_LIMIT)}…` : text}`
    })
    .join('\n\n')
  const peers = describePeers?.(event, request.targetAgentId)
  return (
    repository.briefs.deliveryPrefix(event.roomId, request.targetAgentId, event.id, binding) +
    roomNativeTurnText(
      body ? { ...event, body: `[合并投递，请依次处理以下消息]\n${overflow}${body}` } : event,
      describeAgent,
      // The batch already carries its bounded context; unread background would repeat or expand it.
      body && peers ? { ...peers, unseen: [] } : peers
    )
  )
}

/** Recovery must verify the same bounded batch or continuation that the original attempt sent. */
export function roomRecoveryDeliveryText(
  deps: Pick<RoomNativeDeliveryDependencies, 'repository' | 'describeAgent' | 'describePeers'>,
  event: RoomV2Event,
  request: WakeRequest
): string {
  const deliveries = deps.repository.listDeliveries(event.id)
  const previousId = deliveries.find((item) => item.wakeId === request.wakeId)?.previousAttemptId
  return (
    roomHistoryRetryNotice(deliveries, previousId) +
    (quotaContinuationText(deliveries, previousId) ?? roomNativeDeliveryText(deps, event, request))
  )
}

export async function retryRoomHeldBatch(
  deps: RoomNativeDeliveryDependencies,
  members: readonly RoomV2Delivery[],
  now: string,
  retry: (event: RoomV2Event, previousAttemptId: string, agentId: string) => Promise<WakeReceipt>
): Promise<WakeReceipt> {
  const last = members.at(-1)
  if (!last) {
    throw new Error('room_delivery_batch_empty')
  }
  const event = deps.repository.getEventById(last.roomId, last.eventId)
  if (!event) {
    throw new Error('room_recovery_original_unavailable')
  }
  const request = quotaRetryRequest(
    { ...event, subjectAgentId: last.agentId },
    deps.repository.listDeliveries(event.id),
    last.attemptId,
    now
  )
  if (members.length > 1) {
    deps.repository.createDeliveryBatch(
      {
        ...deliveryRecord(event, request, 'pending', now),
        previousAttemptId: last.attemptId,
        attemptCreatedAt: request.createdAt
      },
      members
    )
  }
  return retry(event, last.attemptId, last.agentId)
}

export function authorizeRoomDeliveryBatch(
  deps: RoomNativeDeliveryDependencies,
  event: RoomV2Event,
  request: WakeRequest
): void {
  const delivery = deps.repository.getDeliveryById(stable('room-delivery', request.wakeId))
  if (event.agentExchange) {
    deps.authorizeAgentEvent!(event)
  }
  for (const id of delivery?.batchMemberIds ?? []) {
    const member = deps.repository.getDeliveryById(id)
    const message = member && deps.repository.getEventById(event.roomId, member.eventId)
    if (
      !member ||
      !message ||
      member.roomId !== event.roomId ||
      member.agentId !== request.targetAgentId
    ) {
      throw new Error('room_delivery_batch_conflict')
    }
    requireStoredAddressedEvent(
      deps.repository,
      message,
      deps.authorizeAgentEvent,
      request.targetAgentId
    )
  }
}

export function failUnsubmittedRoomBatch(
  repository: RoomV2Repository,
  kernel: Pick<CollaborationKernelRepository, 'getWakeReceipt'>,
  members: readonly RoomV2Delivery[],
  error: unknown,
  at: string
): void {
  const last = members.at(-1)
  const current = last && repository.getDeliveryById(last.id)
  const owner = current?.batchDeliveryId
    ? repository.getDeliveryById(current.batchDeliveryId)
    : current
  if (!owner || !['held', 'pending'].includes(owner.status) || owner.executionState === 'started') {
    return
  }
  const receipt = owner.wakeId && kernel.getWakeReceipt(owner.wakeId)
  if (receipt && !['rejected', 'expired', 'held'].includes(receipt.state)) {
    return
  }
  const event = repository.getEventById(owner.roomId, owner.eventId)
  if (!event) {
    return
  }
  const request = owner.previousAttemptId
    ? wakeRequest(
        { ...event, subjectAgentId: owner.agentId },
        { previousAttemptId: owner.previousAttemptId, createdAt: owner.attemptCreatedAt! }
      )
    : wakeRequest({ ...event, subjectAgentId: owner.agentId })
  const reason =
    error instanceof Error && /^[a-z_]{1,100}$/.test(error.message)
      ? error.message
      : 'room_held_delivery_retry_failed'
  recordUndeliveredRoomMessage(repository, event, request, reason, at)
}
