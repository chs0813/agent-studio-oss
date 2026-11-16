import { translate } from '@/i18n/i18n'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import { DashboardOperationTargetButton } from '../studio-ops/DashboardOperationTargetButton'
export function WorkflowRunSourceLinks({ ticket }: { ticket: StudioTicket }): React.JSX.Element {
  const roomId = ticket.dispatch?.roomId ?? null
  return (
    <div className="flex flex-wrap gap-2 border-b p-3">
      <DashboardOperationTargetButton
        target={{ kind: 'ticket', ticketId: ticket.ticketId, roomId }}
        title={ticket.title}
      >
        {translate('agentStudio.cockpitOperations.openTicket', 'Open original work order')}
      </DashboardOperationTargetButton>
      {roomId ? (
        <DashboardOperationTargetButton target={{ kind: 'room', roomId }} title={ticket.title}>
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
  )
}
