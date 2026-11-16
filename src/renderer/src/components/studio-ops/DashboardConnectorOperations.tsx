import { translate } from '@/i18n/i18n'
import type { StudioDashboardOperations } from '../../../../shared/studio-dashboard-operations'
import { formatAutomationDateTime } from '../automations/automation-page-parts'
import { formatWorkflowStatus } from '../workflow/workflow-ui-utils'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
function externalStatus(attempt: StudioDashboardOperations['externalWritebacks'][number]): string {
  const unknown = translate(
    'agentStudio.externalTasks.unknown',
    'Publication result is unverified. Read original evidence; do not resend.'
  )
  if (attempt.status === 'confirmed') {
    return attempt.receiptId
      ? translate('agentStudio.externalTasks.published', 'Published with provider receipt')
      : unknown
  }
  const labels: Record<Exclude<typeof attempt.status, 'confirmed'>, string> = {
    pending: translate('agentStudio.externalTasks.pending', 'Awaiting original approval'),
    declined: translate('agentStudio.externalTasks.declined', 'Original approval declined'),
    sending: translate(
      'agentStudio.externalTasks.sending',
      'Approved; publication is not confirmed'
    ),
    blocked: translate(
      'agentStudio.externalTasks.blocked',
      'Approved; source or execution conditions need verification before sending.'
    ),
    unverifiable: unknown
  }
  return labels[attempt.status]
}
export function DashboardConnectorOperations({
  operations
}: {
  operations: StudioDashboardOperations
}): React.JSX.Element {
  const n8n = operations.n8n
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-sm font-medium">
          {translate(
            'agentStudio.cockpitOperations.externalSync',
            'Original external-source synchronization'
          )}
        </h3>
        {!operations.externalWritebacks.length ? (
          <p className="text-xs text-muted-foreground">
            {translate('agentStudio.cockpitOperations.noRecords', 'No verified original records.')}
          </p>
        ) : null}
        {operations.externalWritebacks.map((attempt) => (
          <article key={attempt.attemptId} className="space-y-2 rounded border p-3">
            <p className="break-all text-xs">
              {attempt.ticketId} · {attempt.attemptId}
            </p>
            <p className="text-xs">{externalStatus(attempt)}</p>
            {attempt.blocker ? (
              <p className="text-xs text-muted-foreground">{attempt.blocker}</p>
            ) : null}
            {attempt.receiptId ? (
              <p className="break-all font-mono text-xs">{attempt.receiptId}</p>
            ) : null}
            <DashboardOperationTargetButton target={attempt.target} title={attempt.ticketId}>
              {translate('agentStudio.cockpitOperations.openTicket', 'Open original work order')}
            </DashboardOperationTargetButton>
          </article>
        ))}
      </section>
      <section className="space-y-3">
        <h3 className="text-sm font-medium">n8n</h3>
        <p className="text-sm">
          {n8n.configuration === 'configured'
            ? translate('agentStudio.cockpitOperations.configured', 'Configured')
            : n8n.configuration === 'unconfigured'
              ? translate('agentStudio.cockpitOperations.unconfigured', 'Unconfigured')
              : translate(
                  'agentStudio.cockpitOperations.configUnavailable',
                  'Configuration unavailable'
                )}
        </p>
        <p className="text-xs text-muted-foreground">
          {translate('agentStudio.cockpitOperations.unverified', 'Unverified')}
        </p>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.cockpitOperations.noHealthProbe',
            'Configuration is not a service health check.'
          )}
        </p>
        {n8n.lastCall ? (
          <div className="space-y-1 text-xs">
            <p>
              {translate(
                'agentStudio.cockpitOperations.actualCall',
                'Latest original execution receipt'
              )}
            </p>
            <p className="break-all font-mono">{n8n.lastCall.executionId}</p>
            <p>
              {n8n.lastCall.source} · {n8n.lastCall.runId} ·{' '}
              {formatWorkflowStatus(n8n.lastCall.status)}
            </p>
            <p>
              {n8n.lastCall.startedAt === null
                ? '—'
                : typeof n8n.lastCall.startedAt === 'number'
                  ? formatAutomationDateTime(n8n.lastCall.startedAt)
                  : n8n.lastCall.startedAt}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.cockpitOperations.noActualCall',
              'No original n8n execution receipt.'
            )}
          </p>
        )}
      </section>
    </div>
  )
}
