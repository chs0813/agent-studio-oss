import type { StudioDashboardActivity } from '../../../../shared/studio-ops-dashboard'
import { translate } from '@/i18n/i18n'
import { DashboardActivities, dashboardActivityReason } from './DashboardActivities'

export function DashboardBlockers({
  activities,
  now
}: {
  activities: readonly StudioDashboardActivity[]
  now: number
}): React.JSX.Element {
  const groups = new Map<string, StudioDashboardActivity[]>()
  for (const activity of activities) {
    const reason = dashboardActivityReason(activity)
    const items = groups.get(reason) ?? []
    items.push(activity)
    groups.set(reason, items)
  }
  if (!groups.size) {
    return (
      <p className="text-sm text-muted-foreground">
        {translate('agentStudio.dashboard.noActivity', '暂无活动')}
      </p>
    )
  }
  return (
    <div className="space-y-3">
      {[...groups].map(([reason, items]) => (
        <div key={reason} className="space-y-2">
          <h3 className="text-xs font-medium">
            {reason} · {items.length}
          </h3>
          <DashboardActivities activities={items} now={now} />
        </div>
      ))}
    </div>
  )
}
