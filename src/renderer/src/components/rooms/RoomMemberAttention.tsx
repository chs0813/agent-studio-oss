import type { RoomV2MemberActivity } from '../../../../shared/room-v2-api-types'
import type { RoomV2ActivityReason } from '../../../../shared/room-v2-activity-reason'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { QuotaResetTime } from '../native-chat/QuotaResetTime'

const REASON_COPY: Record<RoomV2ActivityReason, string> = {
  quota_exhausted: '额度已耗尽',
  delivery_held: '投递已暂停',
  outcome_unknown: '执行结果尚未确认',
  persist_failed: '回复保存失败',
  folder_busy: '工作目录正在被占用',
  grant_required: '需要协作授权',
  approval_pending: '等待审批',
  permission_reconnect: '工具权限已变更，需要重新连接会话',
  delivery_failed: '投递失败'
}

export function RoomMemberAttention({
  activity,
  onResend
}: {
  activity?: RoomV2MemberActivity
  /** Sends the message that failed again; offered only for a failure that was already dealt with. */
  onResend?: (agentId: string, eventId: string) => void
}): React.JSX.Element | null {
  if (activity?.settledFailure && activity.reasonCode) {
    const eventId = activity.eventId
    return (
      <div className="text-[11px] text-muted-foreground" data-room-settled-failure>
        <span>
          {translate('agentStudio.roomV2.settledFailure', '上次投递失败，已处理：{{reason}}', {
            reason: translate(
              `agentStudio.roomV2.reason.${activity.reasonCode}`,
              REASON_COPY[activity.reasonCode]
            )
          })}
        </span>
        {activity.reasonCode === 'quota_exhausted' ? (
          <QuotaResetTime resetAt={activity.quotaResetAt} />
        ) : null}
        {onResend && eventId ? (
          <Button
            variant="link"
            size="xs"
            className="ml-2 h-auto p-0"
            onClick={() => onResend(activity.agentId, eventId)}
          >
            {translate('agentStudio.roomV2.resendFailed', '重新发送')}
          </Button>
        ) : null}
      </div>
    )
  }
  if (activity?.state !== 'attention' || !activity.reasonCode) {
    return null
  }
  const openAttention = (): void => {
    const target = document.getElementById(`room-attention-${activity.attentionId}`)
    if (!target) {
      return
    }
    const section = target.closest('details')
    if (section) {
      section.open = true
    }
    target.scrollIntoView({ block: 'nearest' })
    target.focus({ preventScroll: true })
  }
  return (
    <div className="text-[11px] text-agent-question-text">
      <span>
        {translate(
          `agentStudio.roomV2.reason.${activity.reasonCode}`,
          REASON_COPY[activity.reasonCode]
        )}
      </span>
      {activity.attentionId ? (
        <Button variant="link" size="xs" className="ml-2 h-auto p-0" onClick={openAttention}>
          {translate('agentStudio.roomV2.openAttention', '查看处理方式')}
        </Button>
      ) : null}
      {activity.reasonCode === 'quota_exhausted' ? (
        <QuotaResetTime resetAt={activity.quotaResetAt} />
      ) : null}
    </div>
  )
}
