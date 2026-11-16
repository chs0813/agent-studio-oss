import { translate } from '@/i18n/i18n'
import type { StudioDashboardOperations } from '../../../../shared/studio-dashboard-operations'
import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { DashboardAutomationOperations } from './DashboardAutomationOperations'
import { DashboardWorkflowOperations } from './DashboardWorkflowOperations'
import { DashboardConnectorOperations } from './DashboardConnectorOperations'
export function DashboardOperations({
  operations,
  onOpenNodeHistory
}: {
  operations: StudioDashboardOperations | undefined
  onOpenNodeHistory: (request: StudioWorkflowNodeHistoryInput) => void
}): React.JSX.Element {
  if (!operations) {
    return (
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.cockpitOperations.unavailable',
          'The original operational projection is unavailable.'
        )}
      </p>
    )
  }
  return (
    <div className="space-y-4">
      {operations.unavailable.length ? (
        <p role="status" className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.cockpitOperations.partial',
            'Some original sources are unavailable.'
          )}
          : {operations.unavailable.join(' · ')}
        </p>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <DashboardAutomationOperations operations={operations} />
        <DashboardWorkflowOperations
          operations={operations}
          onOpenNodeHistory={onOpenNodeHistory}
        />
        <DashboardConnectorOperations operations={operations} />
      </div>
    </div>
  )
}
