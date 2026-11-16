import { translate } from '@/i18n/i18n'
import type { StudioDashboardOperations } from '../../../../shared/studio-dashboard-operations'
import {
  formatAutomationDateTime,
  getAutomationRunStatusLabel
} from '../automations/automation-page-parts'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
export function DashboardAutomationOperations({
  operations
}: {
  operations: StudioDashboardOperations
}): React.JSX.Element {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">
        {translate('agentStudio.cockpitOperations.automations', 'Original automations')}
      </h3>
      {!operations.automations.length ? (
        <p className="text-xs text-muted-foreground">
          {translate('agentStudio.cockpitOperations.noRecords', 'No verified original records.')}
        </p>
      ) : null}
      {operations.automations.map((automation) => (
        <article key={automation.automationId} className="space-y-2 rounded border p-3">
          <p className="text-sm font-medium">{automation.name}</p>
          <p className="text-xs text-muted-foreground">
            {automation.enabled
              ? translate('agentStudio.cockpitOperations.enabled', 'Enabled configuration')
              : translate('agentStudio.cockpitOperations.disabled', 'Disabled configuration')}
          </p>
          <p className="text-xs">
            {translate('agentStudio.cockpitOperations.nextRun', 'Next original run')}:{' '}
            {automation.nextRunAt === null
              ? translate('agentStudio.cockpitOperations.noNextRun', 'No next run reported.')
              : formatAutomationDateTime(automation.nextRunAt)}
          </p>
          {automation.lastRun ? (
            <p className="text-xs">
              {translate('agentStudio.cockpitOperations.lastRun', 'Latest original run')}:{' '}
              {getAutomationRunStatusLabel(automation.lastRun.status)} · {automation.lastRun.runId}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <DashboardOperationTargetButton target={automation.target} title={automation.name}>
              {translate(
                'agentStudio.cockpitOperations.openAutomation',
                'Open original automation'
              )}
            </DashboardOperationTargetButton>
            {automation.lastRun ? (
              <DashboardOperationTargetButton
                target={automation.lastRun.target}
                title={automation.name}
              >
                {translate(
                  'agentStudio.cockpitOperations.openAutomationRun',
                  'Open original automation run'
                )}
              </DashboardOperationTargetButton>
            ) : null}
          </div>
        </article>
      ))}
      {operations.automationRuns.length ? (
        <details className="rounded border p-3">
          <summary className="cursor-pointer text-xs">
            {translate(
              'agentStudio.cockpitOperations.automationRuns',
              'Original automation run history'
            )}{' '}
            · {operations.automationRuns.length}
          </summary>
          <ul className="scrollbar-sleek mt-3 max-h-72 space-y-3 overflow-auto">
            {operations.automationRuns.map((run) => (
              <li key={run.runId} className="space-y-1 text-xs">
                <p>
                  {run.runId} · {getAutomationRunStatusLabel(run.status)} ·{' '}
                  {formatAutomationDateTime(run.scheduledFor)}
                </p>
                <DashboardOperationTargetButton target={run.target} title={run.runId}>
                  {translate(
                    'agentStudio.cockpitOperations.openAutomationRun',
                    'Open original automation run'
                  )}
                </DashboardOperationTargetButton>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
