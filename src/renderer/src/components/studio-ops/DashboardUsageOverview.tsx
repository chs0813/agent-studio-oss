import type { UsageMeasurementRow } from '../../../../shared/session-usage-measurements'
import { cacheHitRate, summarizeUsage, type UsageGroup } from './usage-overview'

const percent = (value: number | null) =>
  value === null ? '未提供' : `${Math.round(value * 100)}%`
const amount = (value: number | null) =>
  value === null ? '未提供' : Math.round(value).toLocaleString()

function share(group: UsageGroup, total: UsageGroup): string {
  return group.cost !== null && total.cost ? `${Math.round((group.cost / total.cost) * 100)}%` : ''
}

function Ranking({
  title,
  groups,
  total
}: {
  title: string
  groups: UsageGroup[]
  total: UsageGroup
}) {
  return (
    <div className="min-w-0 space-y-1">
      <h3 className="text-xs font-medium">{title}</h3>
      {groups.slice(0, 8).map((group) => (
        <div className="flex min-w-0 items-center gap-2 text-xs" key={group.key}>
          <span className="min-w-0 flex-1 truncate" title={group.label}>
            {group.label}
          </span>
          <span className="shrink-0 tabular-nums">{amount(group.cost)}</span>
          <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">
            {share(group, total)}
          </span>
          <span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">
            命中 {percent(cacheHitRate(group))}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Where the usage went, at a glance: totals, busiest Agents, busiest Rooms / items. */
export function DashboardUsageOverview({ rows }: { rows: readonly UsageMeasurementRow[] }) {
  const { total, agents, places } = summarizeUsage(rows)
  if (!total.calls) {
    return null
  }
  return (
    <div className="space-y-3" data-studio-usage-overview>
      <div className="grid grid-cols-3 gap-2 text-xs">
        {[
          ['折算成本', amount(total.cost)],
          ['调用次数', amount(total.calls)],
          ['缓存命中率', percent(cacheHitRate(total))]
        ].map(([label, value]) => (
          <div className="rounded-md border p-2" key={label}>
            <div className="text-muted-foreground">{label}</div>
            <div className="text-sm font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Ranking title="消耗最多的 Agent" groups={agents} total={total} />
        <Ranking title="消耗最多的群 / 事项 / 私聊" groups={places} total={total} />
      </div>
    </div>
  )
}
