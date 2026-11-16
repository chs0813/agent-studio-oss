import { useEffect, useState } from 'react'
import type { RoomV2UndeliveredMessage } from '../../../../shared/room-v2-api-types'
import type { StudioPendingActionTarget } from '../../../../shared/studio-pending-actions'
import { RoomRecoveryReview } from '../rooms/RoomRecoveryReview'
import { StudioApprovalReviewClose } from './StudioApprovalReviewClose'
import { RoomUndeliveredMessageActions } from '../rooms/RoomUndeliveredMessageActions'
import { createIdempotencyKey } from '../rooms/use-room-mutation'
import { refreshStudioPendingActions } from './use-studio-pending-actions'

type RoomAttentionTarget = Extract<StudioPendingActionTarget, { kind: 'room_attention' }>

/** Whether the inbox can handle this Room item in place instead of only opening the Room. */
export function hasInlineRoomAttentionActions(target: StudioPendingActionTarget): boolean {
  return (
    target.kind === 'room_attention' &&
    target.action === 'inspect' &&
    !target.binding &&
    (target.category === 'human_required' || target.category === 'delivery_failed')
  )
}

/** A resend is a new Room message to the same member; the original is never replayed. */
async function resendRoomMessage(roomId: string, agentId: string, body: string): Promise<void> {
  const event = await window.api.roomV2.appendMessage({
    roomId,
    body: body.trim(),
    targetAgentId: agentId,
    idempotencyKey: createIdempotencyKey('message')
  })
  await window.api.roomV2.deliverMessage(event)
}

/**
 * The Room's own recovery and resend controls, shown inside the pending inbox and its toast.
 * Why: these items used to offer only a jump into the Room, where the handling card was easy
 * to miss.
 */
export function StudioPendingRoomAttentionActions({
  target,
  agentName
}: {
  target: RoomAttentionTarget
  agentName: string
}): React.JSX.Element | null {
  const [message, setMessage] = useState<RoomV2UndeliveredMessage | null>(null)
  const undelivered = target.category === 'delivery_failed'
  useEffect(() => {
    const list = window.api?.roomV2?.listUndelivered
    if (!undelivered || !list) {
      return
    }
    let cancelled = false
    void list({ roomId: target.roomId }).then(
      (messages) => {
        if (!cancelled) {
          setMessage(messages.find((entry) => entry.attentionId === target.attentionId) ?? null)
        }
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [undelivered, target.roomId, target.attentionId])
  const refresh = (): void => {
    void refreshStudioPendingActions()
  }
  if (target.category === 'human_required' && target.attentionId.startsWith('studio-approval-')) {
    return (
      <StudioApprovalReviewClose
        roomId={target.roomId}
        attentionId={target.attentionId}
        onClosed={refresh}
      />
    )
  }
  if (target.category === 'human_required') {
    return (
      <RoomRecoveryReview
        roomId={target.roomId}
        attentionId={target.attentionId}
        onRecovered={refresh}
      />
    )
  }
  if (!message) {
    return null
  }
  return (
    <RoomUndeliveredMessageActions
      roomId={target.roomId}
      message={message}
      agentName={agentName}
      onResend={(agentId, body) => resendRoomMessage(target.roomId, agentId, body)}
      onResolved={refresh}
    />
  )
}
