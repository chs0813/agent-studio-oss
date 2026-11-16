import { DashboardOperations } from './DashboardOperations'
import { WorkflowNodeHistorySheet } from './WorkflowNodeHistorySheet'
import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { StudioAutonomyDailyView } from './StudioAutonomyDailyView'
import { DashboardUsage } from './DashboardUsage'
import { DashboardUsageControls } from './DashboardUsageControls'
import { DashboardRuntimeEvents } from './DashboardRuntimeEvents'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { resolveStudioRuntimeParameters } from '../../../../shared/studio-runtime-parameters'
import { normalizeUsagePercentageDisplay } from '../../../../shared/usage-percentage-display'
import { UsageRow, getTightestUsageSection } from '../status-bar/UsageRosterPanel'
import { getUsageRosterRowState } from '../status-bar/usage-roster-row-state'
import { useStudioDashboard } from './use-studio-dashboard'
import { DashboardActivities } from './DashboardActivities'
import { DashboardBlockers } from './DashboardBlockers'
import { DashboardTickets } from './DashboardTickets'
import { DashboardDirectMessages } from './DashboardDirectMessages'
import { StudioPendingActionRow } from './StudioPendingActionRow'
import { openStudioPendingAction } from './open-studio-pending-action'
import { splitPendingActions } from './studio-pending-split'
import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'

function Section({
  title,
  count,
  children,
  hidden = false
}: {
  title: string
  count?: number
  children: ReactNode
  hidden?: boolean
}): React.JSX.Element | null {
  if (hidden) {
    return null
  }
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-background p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        {title}
        {count !== undefined ? <Badge variant="secondary">{count}</Badge> : null}
      </h2>
      {children}
    </section>
  )
}

function PendingGroup({
  title,
  items,
  now,
  overdueMs
}: {
  title: string
  items: StudioPendingAction[]
  now: number
  overdueMs: number
}): React.JSX.Element | null {
  if (items.length === 0) {
    return null
  }
  return (
    <div>
      <h3 className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {title}
        <Badge variant="outline">{items.length}</Badge>
      </h3>
      <ul>
        {items.map((item) => (
          <StudioPendingActionRow
            key={item.id}
            item={item}
            now={now}
            overdueMs={overdueMs}
            onOpen={openStudioPendingAction}
          />
        ))}
      </ul>
    </div>
  )
}

export default function StudioDashboardPage(): React.JSX.Element {
  const { snapshot, failed, reload } = useStudioDashboard()
  const view = useAppStore((state) => state.studioDashboardView)
  const [now, setNow] = useState(Date.now)
  const [nodeHistory, setNodeHistory] = useState<StudioWorkflowNodeHistoryInput | null>(null)
  const settings = useAppStore((state) => state.settings?.studioRuntimeParameters)
  const display = normalizeUsagePercentageDisplay(
    useAppStore((state) => state.usagePercentageDisplay)
  )
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const { pendingOverdueMinutes } = resolveStudioRuntimeParameters(settings)
  const title =
    view === 'pending'
      ? translate('agentStudio.navigation.pending', '待我处理')
      : view === 'daily'
        ? translate('agentStudio.navigation.daily', '自治日报')
        : view === 'events'
          ? translate('agentStudio.navigation.events', '事件流')
          : view === 'tickets'
            ? translate('agentStudio.navigation.tickets', '工单')
            : translate('agentStudio.dashboard.title', '仪表台')
  if (!snapshot) {
    return (
      <div
        className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6"
        data-studio-dashboard
      >
        <h1 className="text-base font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {failed
            ? translate('agentStudio.dashboard.loadFailed', '暂时无法读取运行状态')
            : translate('agentStudio.dashboard.loading', '正在读取运行状态…')}
        </p>
        {failed ? (
          <Button variant="outline" onClick={reload}>
            {translate('agentStudio.dashboard.retry', '重试')}
          </Button>
        ) : null}
      </div>
    )
  }
  const quota = [
    snapshot.quota.claude,
    snapshot.quota.codex,
    snapshot.quota.gemini,
    snapshot.quota.opencodeGo,
    snapshot.quota.kimi,
    snapshot.quota.antigravity,
    snapshot.quota.minimax,
    snapshot.quota.grok
  ].filter((provider) => provider !== null)
  const { decisions, faults } = splitPendingActions(snapshot.pending.items)
  const quotaPaused = snapshot.blocked.filter(
    (activity) => activity.reasonCode === 'quota_exhausted'
  )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-studio-dashboard>
      <header className="flex h-9 shrink-0 items-center gap-2 border-b px-4">
        <h1 className="text-sm font-semibold">{title}</h1>
      </header>
      <div className="scrollbar-sleek min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
        {failed || snapshot.unavailable.length > 0 ? (
          <p role="status" className="mb-3 text-sm text-muted-foreground">
            {translate('agentStudio.dashboard.partial', '部分来源暂不可用，保留上次已确认的数据。')}{' '}
            <Button variant="link" onClick={reload}>
              {translate('agentStudio.dashboard.retry', '重试')}
            </Button>
          </p>
        ) : null}
        <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <Section
            hidden={view !== 'overview'}
            title={translate('agentStudio.dashboard.running', '正在执行')}
            count={snapshot.running.length}
          >
            <DashboardActivities activities={snapshot.running} now={now} />
          </Section>
          <Section
            hidden={view !== 'overview'}
            title={translate('agentStudio.dashboard.blocked', '需要关注')}
            count={snapshot.blocked.length}
          >
            <DashboardBlockers activities={snapshot.blocked} now={now} />
          </Section>
          <Section
            hidden={view !== 'overview' && view !== 'pending'}
            title={translate('agentStudio.dashboard.pending', '需要我处理')}
            count={snapshot.pending.items.length}
          >
            {snapshot.pending.items.length ? (
              <div className="space-y-3">
                <PendingGroup
                  title={translate('agentStudio.dashboard.pendingDecisions', '需要你决定')}
                  items={decisions}
                  now={now}
                  overdueMs={pendingOverdueMinutes * 60_000}
                />
                <PendingGroup
                  title={translate('agentStudio.dashboard.pendingFaults', '系统异常（仅供知悉）')}
                  items={faults}
                  now={now}
                  overdueMs={pendingOverdueMinutes * 60_000}
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {translate('agentStudio.dashboard.noPending', '暂无待处理事项')}
              </p>
            )}
          </Section>

          <Section
            hidden={view !== 'overview'}
            title={translate('agentStudio.cockpitOperations.title', 'Original operations')}
          >
            <DashboardOperations
              operations={snapshot.operations}
              onOpenNodeHistory={setNodeHistory}
            />
          </Section>
          <Section
            hidden={view !== 'overview' && view !== 'tickets'}
            title={translate('agentStudio.dashboard.tickets', '部门工单')}
            count={snapshot.tickets.filter(({ ticket }) => ticket.status !== 'accepted').length}
          >
            <DashboardTickets
              tickets={snapshot.tickets}
              now={now}
              workflows={snapshot.operations?.workflows}
            />
          </Section>
          <Section
            hidden={view !== 'overview'}
            title={translate('agentStudio.directMessage.title', 'Agent 私信')}
            count={snapshot.directMessages.length}
          >
            <DashboardDirectMessages messages={snapshot.directMessages} now={now} />
          </Section>
          <Section
            hidden={view !== 'overview'}
            title={translate('agentStudio.dashboard.quota', '额度与恢复')}
          >
            <div className="space-y-4">
              {quota.map((provider) => (
                <UsageRow
                  key={provider.provider}
                  p={provider}
                  display={display}
                  state={getUsageRosterRowState(
                    provider,
                    getTightestUsageSection(provider) !== null
                  )}
                  showSignInAction={false}
                  now={now}
                />
              ))}
            </div>
            {!quota.length ? (
              <p className="text-sm text-muted-foreground">
                {translate('agentStudio.dashboard.noUsage', '尚无用量记录')}
              </p>
            ) : null}
            {quotaPaused.length ? <DashboardActivities activities={quotaPaused} now={now} /> : null}
          </Section>
        </div>
        {view === 'overview' ? <DashboardUsageControls /> : null}
        {view === 'overview' ? <DashboardUsage /> : null}
        {view === 'overview' || view === 'events' ? (
          <DashboardRuntimeEvents
            events={snapshot.events}
            alerts={snapshot.alerts}
            workflows={snapshot.operations?.workflows}
            onOpenNodeHistory={setNodeHistory}
          />
        ) : null}
        {view === 'daily' ? <StudioAutonomyDailyView events={snapshot.events} /> : null}
      </div>
      <WorkflowNodeHistorySheet request={nodeHistory} onClose={() => setNodeHistory(null)} />
    </div>
  )
}
