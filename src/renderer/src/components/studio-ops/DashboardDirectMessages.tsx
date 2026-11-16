import type {
  StudioDirectMessageSummary,
  StudioDirectMessageStatus
} from '../../../../shared/studio-direct-message'
import { Button } from '../ui/button'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'
import { formatRoomRecency } from '../rooms/room-relative-time'
import { openStudioActionTarget } from './open-studio-pending-action'

function statusCopy(status: StudioDirectMessageStatus): string {
  const labels = {
    queued: ['queued', '排队中'],
    delivered: ['delivered', '已送达，等待完成'],
    replied: ['replied', '已回信'],
    no_reply: ['noReply', '无需回复'],
    failed: ['failed', '执行未完成'],
    unknown: ['unknown', '结果待确认'],
    held_quota: ['heldQuota', '等待额度恢复']
  } satisfies Record<StudioDirectMessageStatus, [string, string]>
  const [key, fallback] = labels[status]
  return translate(`agentStudio.directMessage.${key}`, fallback)
}

export function DashboardDirectMessages({
  messages,
  now
}: {
  messages: readonly StudioDirectMessageSummary[]
  now: number
}) {
  if (!messages.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {translate('agentStudio.directMessage.empty', '没有进行中或未回复的私信')}
      </p>
    )
  }
  return (
    <ul className="space-y-2">
      {messages.map((message) => {
        const binding = message.replyItemId ? message.fromBinding : message.toBinding
        return (
          <li key={message.dmId} data-dashboard-dm={message.dmId} className="rounded-md border p-3">
            <p className="break-words text-sm font-medium">
              {message.fromName} → {message.toName}
            </p>
            <p className="text-xs text-muted-foreground">
              {statusCopy(message.status)} · {formatRoomRecency(message.createdAt, now)}
            </p>
            {message.errorCode === 'studio_dm_limit_approval' ? (
              <p className="text-xs text-muted-foreground">
                {translate('agentStudio.directMessage.approval', '等待批准增加往返')}
              </p>
            ) : null}
            <Button
              variant="link"
              size="sm"
              className="px-0"
              disabled={!binding}
              onClick={() =>
                binding &&
                void openStudioActionTarget({ kind: 'session', binding }, message.toName).catch(
                  () =>
                    toast.error(
                      translate(
                        'agentStudio.pendingActions.targetUnavailable',
                        '原处理位置当前不可用，请稍后重试'
                      )
                    )
                )
              }
            >
              {translate('agentStudio.directMessage.open', '打开原会话')}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
