import { ticketCopy } from '@/i18n/studio-ticket-copy'
import { Badge } from '../ui/badge'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog'
import { Button } from '../ui/button'
import { useManagedAgentDirectoryGovernance } from '../sessions/use-managed-agent-directory-governance'
import { setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { openStudioActionTarget } from '../studio-ops/open-studio-pending-action'
import { ExternalTaskTicketFields } from './ExternalTaskTicketFields'
import {
  useExternalTaskTicketImport,
  type ExternalTaskSelection
} from './use-external-task-ticket-import'
export function ExternalTaskTicketDialog({
  selection,
  onClose
}: {
  selection: ExternalTaskSelection
  onClose: () => void
}): React.JSX.Element {
  const flow = useExternalTaskTicketImport(selection)
  const directory = useManagedAgentDirectoryGovernance({ enabled: true })
  async function view(): Promise<void> {
    if (!flow.ticket) {
      return
    }
    const target = {
      kind: 'ticket' as const,
      ticketId: flow.ticket.ticketId,
      roomId: flow.ticket.dispatch?.roomId ?? null
    }
    if (target.roomId) {
      await openStudioActionTarget(target, flow.ticket.title)
    } else {
      setPendingRoomFocus({ target, events: [] })
      const state = useAppStore.getState()
      state.setStudioDashboardView('tickets')
      state.openProjectExtension('studio-dashboard')
    }
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto scrollbar-sleek">
        <DialogHeader>
          <DialogTitle>
            {translate('agentStudio.externalTasks.convert', 'Convert to work order')}
          </DialogTitle>
          <DialogDescription>
            {selection.sourceContext.provider} · {selection.item.kind} · {selection.item.id}
          </DialogDescription>
        </DialogHeader>
        {flow.error || directory.error ? (
          <p role="alert" className="text-sm text-destructive">
            {flow.error ?? directory.error}
          </p>
        ) : null}
        {flow.draft ? (
          <div className="space-y-3">
            <p className="text-sm">
              {flow.draft.request.department} · {flow.draft.request.projectRef.projectId} ·{' '}
              {flow.draft.request.projectRef.repoId}
            </p>
            <p className="text-sm text-muted-foreground">
              {translate(
                'agentStudio.externalTasks.identity',
                'This conversion keeps its original source and request. An explicit retry resolves the same work order.'
              )}
            </p>
            <Button
              disabled={flow.busy}
              onClick={() => {
                if (flow.draft) {
                  void flow.submit(flow.draft.request)
                }
              }}
            >
              {translate('agentStudio.externalTasks.resume', 'Resume the same conversion')}
            </Button>
            {flow.ticket ? (
              <div className="space-y-1 rounded border p-3">
                <p className="font-medium">{flow.ticket.title}</p>
                <Badge variant="outline">{ticketCopy(flow.ticket.status)}</Badge>
                <p className="text-xs">
                  {flow.ticket.department}
                  {flow.ticket.projectRef
                    ? ` · ${flow.ticket.projectRef.projectId} · ${flow.ticket.projectRef.repoId}`
                    : ''}
                </p>
              </div>
            ) : null}
            {flow.ticket ? (
              <Button
                variant="outline"
                onClick={() => {
                  void view()
                }}
              >
                {translate('agentStudio.externalTasks.view', 'View original work order')}
              </Button>
            ) : null}
            {flow.draft.ticketId ? (
              <p className="break-all font-mono text-xs">{flow.draft.ticketId}</p>
            ) : null}
          </div>
        ) : (
          <ExternalTaskTicketFields
            selection={selection}
            directory={directory.snapshot}
            onSubmit={(request) => {
              void flow.submit(request)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
