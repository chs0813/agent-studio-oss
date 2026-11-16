import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

/**
 * An approved call whose result could not be confirmed waits for the operator's check. The
 * Room delivery recovery does not apply to an approval card, so this is its own close action.
 */
export function StudioApprovalReviewClose({
  roomId,
  attentionId,
  onClosed
}: {
  roomId: string
  attentionId: string
  onClosed?: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const close = async (): Promise<void> => {
    setBusy(true)
    setFailed(false)
    try {
      await window.api.roomV2.closeApprovalReview({ roomId, attentionId })
      onClosed?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-2 space-y-1.5">
      <p className="text-muted-foreground">
        {translate(
          'agentStudio.approvalReview.explain',
          '已批准的调用结果无法确认。请先在群里或原任务记录核对是否已经生效，再结束这张卡；原动作不会重放。'
        )}
      </p>
      <Button variant="outline" size="xs" disabled={busy} onClick={() => void close()}>
        {translate('agentStudio.approvalReview.close', '已核对，结束这张卡')}
      </Button>
      {failed ? (
        <p role="alert" className="text-destructive">
          {translate('agentStudio.approvalReview.closeFailed', '没能结束这张卡，请刷新后重试。')}
        </p>
      ) : null}
    </div>
  )
}
