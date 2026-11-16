import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import type { StudioKnowledgeStats } from '../../../../shared/studio-knowledge'
function stateLabel(state: string): string {
  if (['ok', 'normal', 'healthy'].includes(state)) {
    return translate('agentStudio.dataPages.common.normal', 'Normal')
  }
  if (['warning', 'warn', 'attention'].includes(state)) {
    return translate('agentStudio.dataPages.common.attention', 'Attention')
  }
  if (['error', 'failed', 'abnormal'].includes(state)) {
    return translate('agentStudio.dataPages.common.abnormal', 'Abnormal')
  }
  return translate('agentStudio.dataPages.common.unknown', 'Unknown')
}
export function KnowledgeRuntimeStatus({
  stats
}: {
  stats: StudioKnowledgeStats
}): React.JSX.Element {
  const cards = [
    [
      translate('agentStudio.dataPages.knowledge.daily', 'Daily records'),
      stats.health.daily.status
    ],
    [
      translate('agentStudio.dataPages.knowledge.distill', 'Knowledge distillation'),
      stats.health.distill.status
    ],
    [
      translate('agentStudio.dataPages.knowledge.index', 'Knowledge index'),
      stats.health.index.status
    ],
    [translate('agentStudio.dataPages.knowledge.usage', 'Knowledge usage'), stats.usage.status]
  ]
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.dataPages.knowledge.thresholdHint',
          'Thresholds are managed in Settings → Company operations → Runtime parameters.'
        )}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, status]) => (
          <section key={label} className="space-y-3 rounded-lg border p-4">
            <h2 className="text-sm font-medium">{label}</h2>
            <Badge
              variant={
                ['error', 'failed', 'abnormal'].includes(status) ? 'destructive' : 'secondary'
              }
            >
              {stateLabel(status)}
            </Badge>
          </section>
        ))}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">
            {translate('agentStudio.dataPages.knowledge.pendingCount', 'Pending review')}
          </dt>
          <dd className="text-xl tabular-nums">{stats.knowledge.pending}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">
            {translate('agentStudio.dataPages.knowledge.approvedWeek', 'Approved this week')}
          </dt>
          <dd className="text-xl tabular-nums">{stats.knowledge.approved_this_week}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">
            {translate('agentStudio.dataPages.knowledge.used', 'Knowledge references')}
          </dt>
          <dd className="text-xl tabular-nums">{stats.usage.used}</dd>
        </div>
      </dl>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            {translate('agentStudio.dataPages.knowledge.systems', 'Connected systems')}
          </caption>
          <thead>
            <tr className="border-b bg-muted/40">
              <th className="p-3">{translate('agentStudio.dataPages.common.system', 'System')}</th>
              <th>{translate('agentStudio.dataPages.common.status', 'Status')}</th>
              <th>{translate('agentStudio.dataPages.knowledge.eventsDay', 'Events · 24h')}</th>
              <th>{translate('agentStudio.dataPages.knowledge.eventsWeek', 'Events · 7d')}</th>
            </tr>
          </thead>
          <tbody>
            {stats.systems.map((system) => (
              <tr key={system.system} className="border-b last:border-0">
                <td className="p-3 font-mono text-xs">{system.system}</td>
                <td>{stateLabel(system.status)}</td>
                <td className="tabular-nums">{system.events_24h}</td>
                <td className="tabular-nums">{system.events_7d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {translate('agentStudio.dataPages.common.observedAt', 'Observed at')}: {stats.as_of}
      </p>
    </div>
  )
}
