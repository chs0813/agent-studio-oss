import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

/**
 * The operator's answer to a member's @ that arrived without a Room grant: approve grants the
 * member and sends that @; dismiss leaves it unsent. Either closes the item.
 */
export function RoomMentionGrantReview({
  roomId,
  attentionId,
  onDecided
}: {
  roomId: string
  attentionId: string
  onDecided?: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const decide = async (decision: 'approve' | 'dismiss'): Promise<void> => {
    setBusy(true)
    setFailed(false)
    try {
      const result = await window.api.roomV2.decideMentionGrant({ roomId, attentionId, decision })
      if (result === 'already_handled') {
        toast.info(translate('agentStudio.pendingActions.handled', '已被处理'))
      }
      onDecided?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex gap-1.5">
        <Button size="xs" disabled={busy} onClick={() => void decide('approve')}>
          {translate('agentStudio.roomV2.mentionGrantApprove', '批准并发送')}
        </Button>
        <Button variant="outline" size="xs" disabled={busy} onClick={() => void decide('dismiss')}>
          {translate('agentStudio.roomV2.mentionGrantDismiss', '忽略')}
        </Button>
      </div>
      {failed ? (
        <p className="text-destructive">
          {translate('agentStudio.roomV2.mentionGrantFailed', '操作失败，请重试。')}
        </p>
      ) : null}
    </div>
  )
}
