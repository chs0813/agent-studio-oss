import { DashboardModelUsage } from './DashboardModelUsage'
import { DashboardUsageOverview } from './DashboardUsageOverview'
import { cacheHitRate } from './usage-overview'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'
import {
  DEFAULT_USAGE_COST_WEIGHTS,
  type UsageCostWeights,
  type UsageMeasurementSnapshot
} from '../../../../shared/session-usage-measurements'

const unavailable = '未提供'
const number = (value: number | null | undefined) =>
  value == null ? unavailable : Math.round(value).toLocaleString()
const hitRate = (value: number | null) =>
  value === null ? unavailable : `${Math.round(value * 100)}%`
const reasons = [
  ['compaction', '压缩后'],
  ['idle', '闲置超过 60 分钟'],
  ['tools', '工具列表变化'],
  ['other', '其他']
] as const

export function DashboardUsage() {
  const [showModels, setShowModels] = useState(false)
  const [range, setRange] = useState<'today' | '7d'>('today')
  const [weights, setWeights] = useState<UsageCostWeights>(DEFAULT_USAGE_COST_WEIGHTS)
  const [snapshot, setSnapshot] = useState<UsageMeasurementSnapshot | null>(null)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const load = useCallback(
    async (refresh = false) => {
      const request = ++generation.current
      try {
        const result = await window.api.studioDashboard.getMeasurements(range, weights, refresh)
        if (request === generation.current) {
          setSnapshot(result)
          setFailed(false)
        }
      } catch {
        if (request === generation.current) {
          setFailed(true)
        }
      }
    },
    [range, weights]
  )
  useEffect(() => {
    const close = window.api.studioDashboard.onUsageChanged(() => void load())
    void load()
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Request sequence, not a DOM ref.
      generation.current++
      close()
    }
  }, [load])
  const agents = new Map<
    string,
    {
      name: string
      calls: number
      input: number
      context: number
      cacheRead: number
      cacheWrite: number | null
      output: number
      cost: number | null
      sessions: Set<string>
    }
  >()
  for (const row of snapshot?.rows ?? []) {
    if (!row.usage) {
      continue
    }
    const agent = agents.get(row.agentId) ?? {
      name: row.agentName,
      calls: 0,
      input: 0,
      context: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      cost: 0,
      sessions: new Set<string>()
    }
    // One native session can have several labels; count it once for its Agent.
    const key = `${row.system}:${row.sessionId}`
    if (agent.sessions.has(key)) {
      continue
    }
    agent.sessions.add(key)
    agent.calls += row.usage.calls
    agent.input += row.usage.input
    agent.context += row.usage.averageContext * row.usage.calls
    agent.cacheRead += row.usage.cacheRead
    agent.cacheWrite =
      agent.cacheWrite === null || row.usage.cacheWrite === null
        ? null
        : agent.cacheWrite + row.usage.cacheWrite
    agent.output += row.usage.output
    agent.cost =
      agent.cost === null || row.usage.weightedCost === null
        ? null
        : agent.cost + row.usage.weightedCost
    agents.set(row.agentId, agent)
  }
  const headers = [
    'Agent / 会话',
    '调用次数',
    '平均上下文',
    '缓存读',
    '缓存写',
    '缓存命中率',
    '输出',
    '折算成本'
  ]
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-background p-4" data-studio-usage>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">用量 · Agent 与会话</h2>
        <div className="flex gap-2">
          <select
            aria-label="统计范围"
            value={range}
            onChange={(event) => setRange(event.target.value === 'today' ? 'today' : '7d')}
            className="rounded border bg-background p-1 text-xs"
          >
            <option value="today">今天</option>
            <option value="7d">7 天</option>
          </select>
          <Button variant="outline" disabled={snapshot?.scanning} onClick={() => void load(true)}>
            刷新本地记录
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        只读本地用量记录，仅显示数字和会话标签。折算成本为加权 token，非账单金额。缓存写 &gt; 20,000
        计为一次失效；原因仅依据记录中的证据。
      </p>
      <div className="flex flex-wrap gap-3 text-xs">
        {(['read', 'write', 'output'] as const).map((key) => (
          <label key={key}>
            {key === 'read' ? '缓存读' : key === 'write' ? '缓存写' : '输出'}系数{' '}
            <input
              aria-label={`${key}系数`}
              type="number"
              min="0"
              step="0.1"
              value={weights[key]}
              className="w-20 rounded border bg-background p-1"
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isFinite(value) && value >= 0) {
                  setWeights((old) => ({ ...old, [key]: value }))
                }
              }}
            />
          </label>
        ))}
      </div>
      {(failed || snapshot?.failed) && (
        <p role="alert" className="text-xs text-destructive">
          部分本地记录读取失败，未读取的数据不计为零。
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {snapshot?.scanning
          ? '后台计算中，可继续使用其他功能。'
          : snapshot?.scannedAt
            ? `更新于 ${new Date(snapshot.scannedAt).toLocaleString()}`
            : '等待后台读数。'}
      </p>
      {!!snapshot?.unavailableSystems.length && (
        <p className="text-xs">
          {snapshot.unavailableSystems.map((system) => `${system}：该系统未提供`).join('；')}
        </p>
      )}
      {snapshot && !snapshot.scanning && snapshot.rows.length === 0 && (
        <p className="text-xs text-muted-foreground">尚无已关联的 Agent 会话。</p>
      )}
      {snapshot && <DashboardUsageOverview rows={snapshot.rows} />}
      <div className="overflow-x-auto scrollbar-sleek">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              {headers.map((header) => (
                <th className="whitespace-nowrap p-2" key={header}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...agents.entries()].map(([id, row]) => (
              <tr className="border-t font-medium" key={id}>
                <td className="p-2">{row.name} · 合计</td>
                {[
                  number(row.calls),
                  number(row.calls ? row.context / row.calls : 0),
                  number(row.cacheRead),
                  number(row.cacheWrite),
                  hitRate(cacheHitRate(row)),
                  number(row.output),
                  number(row.cost)
                ].map((value, index) => (
                  <td className="p-2" key={headers[index + 1]}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
            {snapshot?.rows.map((row) => (
              <tr
                className="border-t"
                key={JSON.stringify([row.agentId, row.sessionId, row.kind, row.label])}
              >
                <td className="max-w-64 break-words p-2">
                  <div>
                    {row.agentName} · {row.system}
                  </div>
                  <div>
                    {row.kind === 'room' ? '群' : row.kind === 'ticket' ? '工单' : '私聊'} ·{' '}
                    {row.label}
                  </div>
                  <div className="text-muted-foreground">{row.sessionId}</div>
                  {!!row.usage?.cacheMissEvents?.length && (
                    <details>
                      <summary className="cursor-pointer">
                        {row.usage.cacheMissEvents.length} 次缓存失效
                      </summary>
                      {row.usage.cacheMissEvents.map((event) => (
                        <div key={`${event.timestamp}:${event.reason}:${event.cacheWrite}`}>
                          {new Date(event.timestamp).toLocaleString()} ·{' '}
                          {reasons.find(([reason]) => reason === event.reason)?.[1]} · 写{' '}
                          {number(event.cacheWrite)}
                        </div>
                      ))}
                    </details>
                  )}
                  {row.usage?.misses && (
                    <div className="text-muted-foreground">
                      缓存失效：
                      {reasons
                        .map(([reason, label]) => `${label} ${number(row.usage?.misses?.[reason])}`)
                        .join(' · ')}
                    </div>
                  )}
                </td>
                {[
                  number(row.usage?.calls),
                  number(row.usage?.averageContext),
                  number(row.usage?.cacheRead),
                  number(row.usage?.cacheWrite),
                  hitRate(row.usage ? cacheHitRate(row.usage) : null),
                  number(row.usage?.output),
                  number(row.usage?.weightedCost)
                ].map((value, index) => (
                  <td className="p-2" key={headers[index + 1]}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details onToggle={(event) => setShowModels(event.currentTarget.open)}>
        <summary className="cursor-pointer text-xs">原有 Claude 模型统计</summary>
        {showModels && <DashboardModelUsage />}
      </details>
    </section>
  )
}
