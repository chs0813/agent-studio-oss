import { translate } from '@/i18n/i18n'
import type { StudioRuntimeEvent } from '../../../../shared/studio-runtime-events'

export function StudioAutonomyDailyView({
  events
}: {
  events: readonly StudioRuntimeEvent[]
}): React.JSX.Element {
  const reports = events.filter((event) => event.approvalDigest)
  return (
    <section
      className="space-y-4"
      aria-label={translate('agentStudio.navigation.daily', '自治日报')}
    >
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.daily.source',
          '日报来自审批系统的实际决策记录；当前仅展示已读取到的日报。'
        )}
      </p>
      {reports.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          {translate('agentStudio.daily.empty', '尚未读取到自治日报。')}
        </p>
      ) : null}
      {reports.map((event) => {
        const digest = event.approvalDigest
        if (!digest) {
          return null
        }
        return (
          <article key={event.id} className="space-y-3 rounded-lg border bg-background p-4">
            <h2 className="text-sm font-semibold">{digest.day}</h2>
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pb-2">{translate('agentStudio.daily.kind', '类型')}</th>
                  <th>{translate('agentStudio.daily.decidedBy', '决策方')}</th>
                  <th>{translate('agentStudio.daily.decision', '决定')}</th>
                  <th>{translate('agentStudio.daily.count', '数量')}</th>
                </tr>
              </thead>
              <tbody>
                {digest.groups.map((group) => (
                  <tr
                    key={JSON.stringify([
                      group.kind,
                      group.decidedBy,
                      group.decision,
                      group.currency
                    ])}
                    className="border-t"
                  >
                    <td className="py-2">{group.kind}</td>
                    <td>{group.decidedBy}</td>
                    <td>
                      {group.decision === 'approve'
                        ? translate('agentStudio.daily.approve', '批准')
                        : group.decision === 'decline'
                          ? translate('agentStudio.daily.decline', '拒绝')
                          : translate('agentStudio.daily.escalate', '升级')}
                    </td>
                    <td>{group.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {digest.truncated ? (
              <p role="status" className="text-xs text-muted-foreground">
                {translate('agentStudio.daily.truncated', '此日报达到来源上限，记录不完整。')}
              </p>
            ) : null}
          </article>
        )
      })}
    </section>
  )
}
