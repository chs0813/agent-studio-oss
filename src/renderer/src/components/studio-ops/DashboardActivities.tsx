import { ReportedModelLabel } from './ReportedModelLabel'
import type { StudioDashboardActivity } from '../../../../shared/studio-ops-dashboard'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'
import { RoomQuotaRecovery } from '../rooms/RoomQuotaRecovery'
import { NativeQuotaRecovery } from '../native-chat/NativeQuotaRecovery'
import { formatRoomRecency } from '../rooms/room-relative-time'
import { openStudioActionTarget } from './open-studio-pending-action'

export function DashboardActivities({
  activities,
  now
}: {
  activities: readonly StudioDashboardActivity[]
  now: number
}): React.JSX.Element {
  if (!activities.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {translate('agentStudio.dashboard.noActivity', '暂无活动')}
      </p>
    )
  }
  return (
    <ul className="space-y-2">
      {activities.map((activity) => (
        <li
          key={JSON.stringify([activity.agentId, activity.where])}
          className="min-w-0 space-y-1 rounded-md border p-3"
          data-dashboard-activity={activity.agentId}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-words text-sm font-medium">{activity.agentName}</span>
            <span className="text-xs text-muted-foreground">
              {activity.system} ·{' '}
              {activity.model && activity.modelReportedAt ? (
                <ReportedModelLabel model={activity.model} at={activity.modelReportedAt} />
              ) : (
                (activity.model ?? translate('agentStudio.dashboard.modelUnknown', '模型尚未报告'))
              )}
            </span>
          </div>
          <Button
            variant="link"
            size="sm"
            className="h-auto max-w-full whitespace-normal px-0 text-left"
            onClick={() =>
              void openStudioActionTarget(activity.where, activity.agentName).catch(() =>
                toast.error(
                  translate(
                    'agentStudio.pendingActions.targetUnavailable',
                    '原处理位置当前不可用，请稍后重试'
                  )
                )
              )
            }
          >
            {activity.where.title ||
              translate(
                activity.where.kind === 'terminal'
                  ? 'agentStudio.globalActivity.terminal'
                  : 'agentStudio.globalActivity.privateChat',
                activity.where.kind === 'terminal' ? '终端' : '私聊'
              )}
          </Button>
          {activity.state !== 'working' ? (
            <p className="text-xs text-muted-foreground">{dashboardActivityReason(activity)}</p>
          ) : null}
          <p
            className="text-xs text-muted-foreground"
            title={new Date(activity.since).toLocaleString()}
          >
            {formatRoomRecency(activity.since, now)} ·{' '}
            {new Date(activity.since).toLocaleTimeString()}
          </p>
          {activity.reasonCode === 'quota_exhausted' && activity.where.kind === 'session' ? (
            <NativeQuotaRecovery binding={activity.where.binding} resetAt={activity.quotaResetAt} />
          ) : null}
          {activity.reasonCode === 'quota_exhausted' &&
          activity.where.kind === 'room' &&
          activity.attentionId ? (
            <RoomQuotaRecovery roomId={activity.where.roomId} attentionId={activity.attentionId} />
          ) : null}
        </li>
      ))}
    </ul>
  )
}

export function dashboardActivityReason(activity: StudioDashboardActivity): string {
  if (activity.reasonCode === 'quota_exhausted') {
    return translate('agentStudio.dashboard.quotaPaused', '额度暂停')
  }
  if (activity.reasonCode === 'folder_busy') {
    return translate('agentStudio.dashboard.folderBusy', '目录占用，正在排队')
  }
  if (activity.reasonCode === 'persist_failed') {
    return translate('agentStudio.dashboard.persistFailed', '执行结果保存失败')
  }
  if (activity.reasonCode === 'outcome_unknown' || activity.state === 'unverifiable') {
    return translate('agentStudio.dashboard.unknown', '执行进展或结果尚未确认')
  }
  if (activity.state === 'queued') {
    return translate('agentStudio.dashboard.queued', '排队中')
  }
  return translate('agentStudio.dashboard.needsAttention', '需要处理')
}
