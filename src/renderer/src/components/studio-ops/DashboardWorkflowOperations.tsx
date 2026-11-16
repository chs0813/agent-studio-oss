import { translate } from '@/i18n/i18n'
import type { StudioDashboardOperations } from '../../../../shared/studio-dashboard-operations'
import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { Button } from '../ui/button'
import { formatWorkflowStatus } from '../workflow/workflow-ui-utils'
import { DashboardOperationTargetButton } from './DashboardOperationTargetButton'
export function DashboardWorkflowOperations({
  operations,
  onOpenNodeHistory
}: {
  operations: StudioDashboardOperations
  onOpenNodeHistory: (request: StudioWorkflowNodeHistoryInput) => void
}): React.JSX.Element {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">
        {translate('agentStudio.cockpitOperations.workflows', 'Original workflow runs')}
      </h3>
      {!operations.workflows.length ? (
        <p className="text-xs text-muted-foreground">
          {translate('agentStudio.cockpitOperations.noRecords', 'No verified original records.')}
        </p>
      ) : null}
      {operations.workflows.map((workflow) => {
        const bound =
          workflow.verification === 'bound' && Boolean(workflow.target && workflow.ticketId)
        return (
          <article key={workflow.runId} className="space-y-3 rounded border p-3">
            <p className="text-sm font-medium">{workflow.name}</p>
            <p className="text-xs">
              {formatWorkflowStatus(workflow.status)} · {workflow.updatedAt}
            </p>
            {bound ? (
              <div className="flex flex-wrap gap-2">
                <DashboardOperationTargetButton target={workflow.target} title={workflow.name}>
                  {translate('agentStudio.cockpitOperations.openRun', 'Open original run')}
                </DashboardOperationTargetButton>
                {workflow.ticketId ? (
                  <DashboardOperationTargetButton
                    target={{
                      kind: 'ticket',
                      ticketId: workflow.ticketId,
                      roomId: workflow.roomId
                    }}
                    title={workflow.name}
                  >
                    {translate(
                      'agentStudio.cockpitOperations.openTicket',
                      'Open original work order'
                    )}
                  </DashboardOperationTargetButton>
                ) : null}
                {workflow.roomId ? (
                  <DashboardOperationTargetButton
                    target={{ kind: 'room', roomId: workflow.roomId }}
                    title={workflow.name}
                  >
                    {translate('agentStudio.cockpitOperations.openRoom', 'Open original Room')}
                  </DashboardOperationTargetButton>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {translate(
                      'agentStudio.cockpitOperations.noRoom',
                      'No original dispatch Room is available.'
                    )}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {translate(
                  'agentStudio.cockpitOperations.bindingUnverified',
                  'The original ticket/run binding is unverified; navigation is unavailable.'
                )}
              </p>
            )}
            <ul className="space-y-2">
              {workflow.nodes.map((node) => (
                <li key={node.nodeId} className="space-y-1 border-t pt-2 text-xs">
                  <p>
                    {node.nodeId} · {node.kind} · {formatWorkflowStatus(node.status)} ·{' '}
                    {translate('agentStudio.cockpitOperations.attempts', 'Recorded attempts')}:{' '}
                    {node.attempts}
                  </p>
                  {node.failureReason ? (
                    <p className="text-muted-foreground">{node.failureReason}</p>
                  ) : null}
                  {bound ? (
                    <div className="flex flex-wrap gap-2">
                      <DashboardOperationTargetButton target={node.target} title={workflow.name}>
                        {translate(
                          'agentStudio.cockpitOperations.openNode',
                          'Locate original node'
                        )}
                      </DashboardOperationTargetButton>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (workflow.ticketId) {
                            onOpenNodeHistory({
                              ticketId: workflow.ticketId,
                              runId: workflow.runId,
                              nodeId: node.nodeId
                            })
                          }
                        }}
                      >
                        {translate(
                          'agentStudio.cockpitOperations.readHistory',
                          'Read original session history'
                        )}
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </article>
        )
      })}
    </section>
  )
}
