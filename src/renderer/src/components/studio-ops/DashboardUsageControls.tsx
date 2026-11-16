import { useEffect, useState } from 'react'
import {
  describeQuotaAlert,
  type StudioUsageControls
} from '../../../../shared/studio-usage-controls'

const REFRESH_MS = 30_000

/** What is limiting automatic Agent work right now (read-only). */
export function DashboardUsageControls() {
  const [controls, setControls] = useState<StudioUsageControls | null>(null)
  useEffect(() => {
    let active = true
    // Hosts without the usage controls (web preview, older bridges) show nothing.
    const read = window.api?.studioDashboard?.getUsageControls
    if (!read) {
      return
    }
    const load = () =>
      read()
        .then((next) => active && setControls(next))
        .catch(() => active && setControls(null))
    void load()
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])
  if (!controls) {
    return null
  }
  const { budget, held, reserved, alerts } = controls
  const waiting = held.budget + held.merge + held.quota + held.busy
  return (
    <section
      className="min-w-0 space-y-2 rounded-lg border bg-background p-4 text-xs"
      data-studio-usage-controls
    >
      <h2 className="text-sm font-semibold">自动唤醒与额度</h2>
      {budget && (
        <p>
          最近 {budget.windowMinutes} 分钟自动唤醒 {budget.used} / {budget.total} 次（每个 Agent
          最多 {budget.perAgent} 次）
          {budget.busiest.length > 0 &&
            `；最多：${budget.busiest.map((entry) => `${entry.agentName} ${entry.count}`).join('、')}`}
          。你自己发的消息不计入。
        </p>
      )}
      <p>
        群消息排队 {waiting} 条：等待唤醒额度 {held.budget}，合并中 {held.merge}，等待额度恢复{' '}
        {held.quota}，等成员空闲 {held.busy}。
      </p>
      <p>
        {reserved.length
          ? `已到 ${controls.reservePercent}% 预留线、自动任务暂停的系统：${reserved
              .map((entry) => `${entry.provider} ${entry.percent}%`)
              .join('、')}（额度重置后自动继续）`
          : `各系统 5 小时额度都在 ${controls.reservePercent}% 预留线以下。`}
      </p>
      <div>
        <div className="font-medium">最近额度告警</div>
        {alerts.length === 0 ? (
          <div className="text-muted-foreground">暂无</div>
        ) : (
          alerts.map((alert) => (
            <div key={`${alert.at}:${alert.provider}:${alert.kind}`}>
              {new Date(alert.at).toLocaleString()} · {describeQuotaAlert(alert)}
            </div>
          ))
        )}
      </div>
    </section>
  )
}
