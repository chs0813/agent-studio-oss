import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useStudioAgentActivity } from './use-studio-agent-activity'
import { openStudioActionTarget } from './open-studio-pending-action'

export function AgentGlobalActivity({
  agentId,
  roomId,
  showIdle = false
}: {
  agentId: string
  roomId?: string
  showIdle?: boolean
}): React.JSX.Element | null {
  const snapshot = useStudioAgentActivity()
  const activity = snapshot.items.find((item) => item.agentId === agentId)
  const [now, setNow] = useState(Date.now)
  const working = activity?.state === 'working'
  useEffect(() => {
    if (!working) {
      return
    }
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [working])
  if (snapshot.unavailable) {
    return showIdle ? (
      <span className="text-xs text-muted-foreground">
        {translate('agentStudio.globalActivity.unavailable', '状态暂不可确认')}
      </span>
    ) : null
  }
  if (!activity || activity.state === 'done') {
    return showIdle ? (
      <span className="text-xs text-muted-foreground">
        {translate('agentStudio.globalActivity.idle', '空闲')}
      </span>
    ) : null
  }
  if (roomId && activity.where.kind === 'room' && activity.where.roomId === roomId) {
    return null
  }
  const location =
    activity.where.title ||
    (activity.where.kind === 'terminal'
      ? translate('agentStudio.globalActivity.terminal', '终端')
      : translate('agentStudio.globalActivity.privateChat', '私聊'))
  const label =
    activity.reasonCode === 'quota_exhausted'
      ? translate('agentStudio.globalActivity.quota', '{{location}} · 额度已用完', { location })
      : activity.reasonCode === 'folder_busy'
        ? translate('agentStudio.globalActivity.folderQueue', '{{location}} · 目录排队', {
            location
          })
        : activity.state === 'working' && activity.reasonCode === 'background_work'
          ? translate('agentStudio.globalActivity.background', '{{location}} · 后台任务执行中', {
              location
            })
          : activity.state === 'working'
            ? translate('agentStudio.globalActivity.working', '正在 {{location}} 执行', {
                location
              })
            : activity.state === 'queued'
              ? translate('agentStudio.globalActivity.queued', '{{location}} · 排队中', {
                  location
                })
              : activity.state === 'unverifiable'
                ? translate('agentStudio.globalActivity.unknown', '{{location}} · 进展无法确认', {
                    location
                  })
                : translate('agentStudio.globalActivity.attention', '{{location}} · 需要处理', {
                    location
                  })
  const seconds = Math.max(0, Math.floor((now - Date.parse(activity.since)) / 1000))
  const elapsed =
    working && Number.isFinite(seconds)
      ? translate('agentStudio.roomV2.elapsedMinutes', '{{minutes}} 分 {{seconds}} 秒', {
          minutes: Math.floor(seconds / 60),
          seconds: seconds % 60
        })
      : null
  return (
    <button
      type="button"
      data-agent-global-activity={agentId}
      className="block min-w-0 truncate text-left text-xs text-muted-foreground hover:underline"
      title={label}
      onClick={() =>
        void openStudioActionTarget(activity.where, location).catch(() =>
          toast.error(
            translate(
              'agentStudio.pendingActions.targetUnavailable',
              '原处理位置当前不可用，请稍后重试'
            )
          )
        )
      }
    >
      {activity.state === 'working' && activity.directMessage && activity.where.kind !== 'room'
        ? translate('agentStudio.directMessage.working', '正在处理 {{name}} 的私信', {
            name: activity.directMessage.fromName
          })
        : label}
      {elapsed ? ` · ${elapsed}` : ''}
      {activity.where.kind === 'room' ? (
        <span className="ml-1 underline">
          {translate('agentStudio.chat.place.openRoom', 'Open Room')}
        </span>
      ) : null}
    </button>
  )
}
