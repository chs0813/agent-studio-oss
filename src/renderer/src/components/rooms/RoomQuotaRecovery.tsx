import { useState } from 'react'
import type { RoomV2QuotaRecoveryPreview } from '../../../../shared/room-v2-api-types'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'

export function RoomQuotaRecovery({
  roomId,
  attentionId,
  onRecovered,
  agentName
}: {
  roomId: string
  attentionId: string
  onRecovered?: () => void
  agentName?: (agentId: string) => string
}): React.JSX.Element {
  const [preview, setPreview] = useState<RoomV2QuotaRecoveryPreview | null>(null)
  const [previewedAt, setPreviewedAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function proceed() {
    setBusy(true)
    setFailed(false)
    try {
      if (preview) {
        const receipt = await window.api.roomV2.resumeQuotaDelivery({
          roomId,
          attentionId,
          expectedPrivateItemIds: preview.privateMessages.items.map((item) => item.id)
        })
        setPreview(null)
        setFailed(receipt.state === 'failed' || receipt.state === 'unknown')
        onRecovered?.()
      } else {
        const next = await window.api.roomV2.previewQuotaRecovery({ roomId, attentionId })
        setPreviewedAt(Date.now())
        setPreview(next)
      }
    } catch {
      setFailed(true)
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-1 space-y-1">
      <Button
        variant="link"
        size="xs"
        className="h-auto px-0"
        disabled={busy}
        onClick={() => void proceed()}
      >
        {preview
          ? translate('agentStudio.nativeQueue.block.resume', '检查额度并继续')
          : translate('agentStudio.nativeQueue.block.preview', '查看待恢复消息')}
      </Button>
      {preview ? (
        <div>
          <p>
            {preview.roomTitle} ·{' '}
            {translate('agentStudio.roomV2.quotaPausedFor', '已暂停 {{minutes}} 分钟', {
              minutes: Math.max(
                0,
                Math.floor((previewedAt - Date.parse(preview.pausedAt)) / 60_000)
              )
            })}
          </p>
          <p className="break-words">
            {agentName?.(preview.agentId) ?? preview.agentId} · {preview.text}
          </p>
          {preview.privateMessages.items.length ? (
            <>
              <p>
                {translate(
                  'agentStudio.roomV2.quotaPrivateQueue',
                  '同账号的以下私聊消息也会恢复排队执行：'
                )}
              </p>
              <ul className="scrollbar-sleek max-h-40 space-y-1 overflow-y-auto">
                {preview.privateMessages.items.map((item) => (
                  <li key={item.id} className="break-words">
                    {readManagedAgentInstances().find((agent) => agent.id === item.managedAgentId)
                      ?.displayName ?? item.sessionId}{' '}
                    · {item.text}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
      {failed ? (
        <p role="alert">
          {translate(
            'agentStudio.roomV2.quotaNotResumed',
            '尚未恢复投递。请重新检查待处理状态与额度；执行结果不明的消息需先核验回执。'
          )}
        </p>
      ) : null}
    </div>
  )
}
