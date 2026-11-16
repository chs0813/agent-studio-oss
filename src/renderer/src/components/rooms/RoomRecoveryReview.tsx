import { useEffect, useState } from 'react'
import type { RoomV2RecoveryReview } from '../../../../shared/room-v2-api-types'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

export function RoomRecoveryReview({
  roomId,
  attentionId,
  onRecovered
}: {
  roomId: string
  attentionId: string
  onRecovered?: () => void
}): React.JSX.Element {
  const [review, setReview] = useState<RoomV2RecoveryReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const inspect = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setReview(await window.api.roomV2.reviewRecovery({ roomId, attentionId }))
    } catch {
      setError(translate('agentStudio.roomV2.recoveryReadFailed', '原会话证据读取失败，保持暂停。'))
    } finally {
      setBusy(false)
    }
  }

  // Why automatic: the operator used to see only a verify button and no way to give the turn up.
  useEffect(() => {
    void inspect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per item
  }, [roomId, attentionId])

  const recover = async (abandon = false): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await (abandon ? window.api.roomV2.abandonDelivery : window.api.roomV2.recoverReply)({
        roomId,
        attentionId
      })
      onRecovered?.()
    } catch {
      setReview(null)
      setError(
        translate('agentStudio.roomV2.recoveryFailed', '正在自动核对原会话；确认空闲前继续挂起。')
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      {review ? (
        <p className="text-muted-foreground">
          {review.outcome === 'verified'
            ? translate(
                'agentStudio.roomV2.recoveryVerified',
                '已核对原会话的精确完成回执，可恢复该回信。'
              )
            : review.outcome === 'failed'
              ? translate(
                  'agentStudio.roomV2.recoveryTerminalFailed',
                  '原回合已确认执行失败；可收口失败并继续使用原会话，不会重发旧消息。'
                )
              : review.outcome === 'unsupported'
                ? translate(
                    'agentStudio.roomV2.recoveryUnsupported',
                    '正在等待原会话空闲后核对历史记录；一小时仍无法核实将转为故障。'
                  )
                : translate(
                    'agentStudio.roomV2.recoveryUnconfirmed',
                    '正在核对原会话；确认未收到时只补投一次。'
                  )}
        </p>
      ) : null}
      {review?.replyPreview ? (
        <p className="scrollbar-sleek max-h-20 overflow-y-auto break-words rounded border bg-muted/30 p-2 text-foreground">
          {review.replyPreview}
        </p>
      ) : null}
      {review?.outcome === 'verified' || review?.outcome === 'failed' ? (
        <Button variant="secondary" size="xs" disabled={busy} onClick={() => void recover()}>
          {review.outcome === 'failed'
            ? translate('agentStudio.roomV2.closeVerifiedFailure', '确认原回合失败')
            : translate('agentStudio.roomV2.restoreVerifiedReply', '恢复已核验回信')}
        </Button>
      ) : null}
      {review?.outcome !== 'verified' && review?.outcome !== 'failed' ? (
        // Cancellation keeps the member busy until its original owner confirms it stopped.
        <Button variant="outline" size="xs" disabled={busy} onClick={() => void recover(true)}>
          {translate('agentStudio.roomV2.abandonUnprovenTurn', '取消这一轮（停止后继续）')}
        </Button>
      ) : null}
      {(review?.outcome === 'unconfirmed' || review?.outcome === 'unsupported') &&
      review.executionState === 'live' ? (
        <p>
          {translate('agentStudio.nativeQueue.executionLive', '宿主仍有活跃执行，消息继续排队。')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
