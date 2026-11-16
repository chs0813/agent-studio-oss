import type { useWorkflowTicketLaunch } from './use-workflow-ticket-launch'
import { ticketCopy } from '@/i18n/studio-ticket-copy'
import { formatWorkflowStatus } from './workflow-ui-utils'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { translate } from '@/i18n/i18n'

export function WorkflowTicketLaunchStatus({
  flow,
  onViewRun
}: {
  flow: ReturnType<typeof useWorkflowTicketLaunch>
  onViewRun: (id: string) => void
}): React.JSX.Element | null {
  const { draft, ticket, run, preview, busy, error } = flow
  if (!draft) {
    return null
  }
  const registered = Boolean(
    ticket?.execution?.mode === 'workflow' && ticket.execution.workflowRunId && !run
  )
  return (
    <section className="space-y-4">
      <h3 className="font-medium">{draft.request.title}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-all text-xs text-muted-foreground">
        <dt>requestId</dt>
        <dd>{draft.request.requestId}</dd>
        <dt>runId</dt>
        <dd>{draft.workflowRunId}</dd>
        <dt>ticketId</dt>
        <dd>{draft.ticketId ?? '—'}</dd>
      </dl>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {ticket ? (
        <div className="space-y-2 text-sm">
          <Badge variant="outline">{ticketCopy(ticket.status)}</Badge>
          <p>
            {ticket.waitingReason
              ? ticketCopy(ticket.waitingReason)
              : translate(
                  'agentStudio.workflowLaunch.ticketReady',
                  'Read the current ticket and workspace facts before previewing dispatch.'
                )}
          </p>
          {ticket.workspaces?.map((workspace) => (
            <p
              key={`${workspace.hostId}:${workspace.workspaceId}`}
              className="break-all text-xs text-muted-foreground"
            >
              {workspace.hostId} · {workspace.workspacePath}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {translate(
            'agentStudio.workflowLaunch.creationUnknown',
            'The creation result is not confirmed. Keep this request identity; retrying submits the same request.'
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!draft.ticketId ? (
          <Button disabled={busy} onClick={flow.retryCreate}>
            {translate('agentStudio.workflowLaunch.retryCreate', 'Retry the same creation request')}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onClick={flow.refresh}>
            {translate('agentStudio.workflowLaunch.refresh', 'Read original status')}
          </Button>
        )}
        {ticket && !run ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              void flow.inspect()
            }}
          >
            {translate('agentStudio.workflowLaunch.preview', 'Preview dispatch')}
          </Button>
        ) : null}
      </div>
      {preview ? (
        <div className="space-y-2 rounded border p-3">
          <p className="text-sm">
            {translate(
              'agentStudio.workflowLaunch.previewOnly',
              'This is dispatch configuration, not proof of execution.'
            )}
          </p>
          {[...new Set(preview.result.reasons)].map((reason) => (
            <p key={reason} className="text-sm text-muted-foreground">
              {reason}
            </p>
          ))}
          {preview.result.targets.map((target) => (
            <p key={target.nodeId} className="break-all text-xs">
              {target.nodeId} · {target.agentId} · {target.provider} · {target.hostId} ·{' '}
              {target.approvedRoot}
            </p>
          ))}
          <p className="break-all font-mono text-xs">{preview.result.previewHash ?? '—'}</p>
          {preview.result.ready && preview.result.previewHash && !registered && !run ? (
            <Button
              disabled={busy}
              onClick={() => {
                void flow.start()
              }}
            >
              {translate('agentStudio.workflowLaunch.confirm', 'Confirm and start this work order')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {registered ? (
        <p role="status" className="text-sm text-muted-foreground">
          {translate(
            'agentStudio.workflowLaunch.runUnknown',
            'A run identity is registered, but its result is not confirmed. The original execution owner must verify it; do not create another run.'
          )}
        </p>
      ) : null}
      {run ? (
        <div className="space-y-2">
          <p className="text-sm">
            {translate(
              'agentStudio.workflowLaunch.recorded',
              'The original owner has a run record:'
            )}{' '}
            {formatWorkflowStatus(run.status)}
          </p>
          <Button onClick={() => onViewRun(run.workflowRunId)}>
            {translate('agentStudio.workflowLaunch.timeline', 'View the original run timeline')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
