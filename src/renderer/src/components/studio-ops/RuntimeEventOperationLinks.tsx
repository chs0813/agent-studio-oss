import { translate } from '@/i18n/i18n'
import type { StudioRuntimeEvent } from '../../../../shared/studio-runtime-events'
import type { StudioDashboardWorkflow } from '../../../../shared/studio-dashboard-operations'
import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { studioRuntimeOperationTarget } from '../../../../shared/studio-runtime-operation-ref'
import { Button } from '../ui/button'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
export function RuntimeEventOperationLinks({
  event,
  workflows,
  onOpenNodeHistory
}: {
  event: StudioRuntimeEvent
  workflows?: readonly StudioDashboardWorkflow[]
  onOpenNodeHistory?: (request: StudioWorkflowNodeHistoryInput) => void
}): React.JSX.Element | null {
  const operation = event.operation
  if (!operation) {
    return null
  }
  if (
    operation.kind === 'workflow_run' &&
    !workflows?.some(
      (workflow) =>
        workflow.verification === 'bound' &&
        workflow.ticketId === operation.ticketId &&
        workflow.runId === operation.runId &&
        workflow.target !== null
    )
  ) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {translate(
          'agentStudio.cockpitOperations.bindingUnverified',
          'The original ticket/run binding is unverified; navigation is unavailable.'
        )}
      </p>
    )
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <DashboardOperationTargetButton
        target={studioRuntimeOperationTarget(operation)}
        title={event.reason ?? event.id}
      >
        {translate('agentStudio.cockpitOperations.openEventSource', 'Open original event source')}
      </DashboardOperationTargetButton>
      {operation.kind === 'workflow_run' && operation.nodeId && onOpenNodeHistory ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (operation.nodeId) {
              onOpenNodeHistory({
                ticketId: operation.ticketId,
                runId: operation.runId,
                nodeId: operation.nodeId
              })
            }
          }}
        >
          {translate('agentStudio.cockpitOperations.readHistory', 'Read original session history')}
        </Button>
      ) : null}
    </div>
  )
}
