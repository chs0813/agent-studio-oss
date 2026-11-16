import { translate } from '@/i18n/i18n'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import { Button } from '../ui/button'
import { openStudioActionTarget } from '../studio-ops/open-studio-pending-action'
import { useExternalTaskWriteback } from './use-external-task-writeback'
import { ExternalTaskWritebackAttemptView } from './ExternalTaskWritebackAttemptView'
import { ExternalTaskWritebackForm } from './ExternalTaskWritebackForm'
export function ExternalTaskSourcePanel({ ticket }: { ticket: StudioTicket }): React.JSX.Element {
  const flow = useExternalTaskWriteback(ticket)
  const roomId = ticket.dispatch?.roomId
  const approvalRoomId = flow.draft?.request.roomId ?? roomId
  return (
    <section className="space-y-3 rounded border p-3">
      <h4 className="font-medium">
        {translate('agentStudio.externalTasks.source', 'Original external source')}
      </h4>
      {flow.error ? (
        <p role="alert" className="text-destructive">
          {flow.error}
        </p>
      ) : null}
      {flow.source ? (
        <div className="space-y-1">
          <p>{flow.source.title}</p>
          <p className="break-all text-xs">
            {flow.source.source.context.provider} · {flow.source.source.context.hostId} ·{' '}
            {flow.source.source.context.projectId} · {flow.source.source.context.repoId ?? '—'} ·{' '}
            {flow.source.source.context.accountLabel ?? '—'}
          </p>
          {ticket.projectRef ? (
            <p className="break-all text-xs">
              {translate('agentStudio.externalTasks.project', 'Execution Project')}:{' '}
              {ticket.projectRef.projectId} · {ticket.projectRef.repoId}
            </p>
          ) : null}
          <p className="text-muted-foreground">
            {translate(
              'agentStudio.externalTasks.readonly',
              'External state is read-only; the work order does not overwrite it.'
            )}
          </p>
          <p>
            {flow.source.state} · {flow.source.revision}
          </p>
          <p className="break-all font-mono text-xs">{flow.source.source.providerItemId}</p>
          <a
            className="block break-all text-xs underline"
            href={flow.source.source.url}
            target="_blank"
            rel="noreferrer"
          >
            {flow.source.source.url}
          </a>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={flow.busy}
          onClick={() => {
            void flow.refresh()
          }}
        >
          {translate('agentStudio.externalTasks.refresh', 'Read original status')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={flow.busy}
          onClick={() => {
            void flow.reconcile()
          }}
        >
          {translate('agentStudio.externalTasks.reconcile', 'Check original publication result')}
        </Button>
        {approvalRoomId ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void openStudioActionTarget({ kind: 'room', roomId: approvalRoomId }, ticket.title)
            }}
          >
            {translate('agentStudio.externalTasks.queue', 'Open original approval queue')}
          </Button>
        ) : null}
      </div>
      {flow.preview?.attempts.map((attempt) => (
        <ExternalTaskWritebackAttemptView
          key={attempt.action.attemptId}
          attempt={attempt}
          onOpenApproval={() => {
            void openStudioActionTarget(
              { kind: 'room', roomId: attempt.action.roomId },
              ticket.title
            )
          }}
        />
      ))}
      {flow.draft ? (
        <p role="status" className="text-muted-foreground">
          {translate(
            'agentStudio.externalTasks.submitted',
            'This original request has been submitted. Verify its result before configuring another request.'
          )}
        </p>
      ) : null}
      {flow.canConfigureAnother ? (
        <Button size="sm" variant="outline" onClick={flow.configureAnother}>
          {translate('agentStudio.externalTasks.another', 'Configure another approval request')}
        </Button>
      ) : null}
      {flow.canConfigure && flow.source && roomId ? (
        <ExternalTaskWritebackForm
          source={flow.source}
          disabled={flow.busy || Boolean(flow.error)}
          onRequest={(action) => {
            void flow.requestApproval(action)
          }}
        />
      ) : null}
      {!roomId ? (
        <p className="text-muted-foreground">
          {translate(
            'agentStudio.externalTasks.noRoom',
            'Wait for the original work order dispatch Room before requesting external approval.'
          )}
        </p>
      ) : null}
    </section>
  )
}
