/** What limits automatic Agent turns right now, for the usage page (read-only). */
export type StudioQuotaAlert = {
  at: number
  provider: string
  kind: 'fast_burn' | 'near_limit' | 'account_switched'
  from: number | null
  to: number | null
}

export function describeQuotaAlert(alert: StudioQuotaAlert): string {
  const name = alert.provider === 'claude' ? 'Claude' : alert.provider
  if (alert.kind === 'fast_burn') {
    return `${name} 5 小时额度 10 分钟内 ${alert.from}% → ${alert.to}%`
  }
  if (alert.kind === 'near_limit') {
    return `${name} 5 小时额度已到 ${alert.to}%`
  }
  return 'Studio 已切换 Claude 账号'
}

export type StudioUsageControls = {
  budget: {
    windowMinutes: number
    perAgent: number
    total: number
    used: number
    busiest: { agentId: string; agentName: string; count: number }[]
  } | null
  /** Room messages waiting, by why they wait. */
  held: { budget: number; merge: number; quota: number; busy: number }
  /** Systems whose automatic turns currently wait for their five-hour window to reset. */
  reserved: { provider: string; percent: number }[]
  reservePercent: number
  alerts: StudioQuotaAlert[]
}
