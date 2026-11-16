import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { StudioPendingActionTarget } from '../../../../shared/studio-pending-actions'
import { isWorkflowTicketRun } from '../../../../shared/agent-studio/studio-workflow-ticket-binding'
import { DashboardOperationTargetButton } from '../studio-ops/DashboardOperationTargetButton'
export function WorkflowTicketRunLink({
  ticket
}: {
  ticket: StudioTicket
}): React.JSX.Element | null {
  const execution = ticket.execution
  return execution?.mode === 'workflow' && execution.workflowRunId ? (
    <VerifiedWorkflowTicketRunLink
      key={JSON.stringify([ticket.ticketId, execution.workflowRunId, ticket.updatedAt])}
      ticketId={ticket.ticketId}
      runId={execution.workflowRunId}
    />
  ) : null
}
function VerifiedWorkflowTicketRunLink({
  ticketId,
  runId
}: {
  ticketId: string
  runId: string
}): React.JSX.Element {
  const [target, setTarget] = useState<Extract<
    StudioPendingActionTarget,
    { kind: 'workflow_run' }
  > | null>(null)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)
  const read = useCallback(async (): Promise<void> => {
    const next = ++generation.current
    setTarget(null)
    setError(null)
    try {
      const api = window.api?.workflow
      if (!api?.getTicketV2 || !api.get) {
        throw new Error(
          translate(
            'agentStudio.cockpitOperations.bindingUnverified',
            'The original ticket/run binding is unverified; navigation is unavailable.'
          )
        )
      }
      const [ticket, run] = await Promise.all([api.getTicketV2({ ticketId }), api.get(runId)])
      if (next !== generation.current) {
        return
      }
      if (!ticket || !run || run.workflowRunId !== runId || !isWorkflowTicketRun(ticket, run)) {
        throw new Error(
          translate(
            'agentStudio.cockpitOperations.bindingUnverified',
            'The original ticket/run binding is unverified; navigation is unavailable.'
          )
        )
      }
      setTarget({ kind: 'workflow_run', ticketId, runId, roomId: ticket.dispatch?.roomId ?? null })
    } catch (cause) {
      if (next === generation.current) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
  }, [ticketId, runId])
  useEffect(() => {
    void read()
    const stop = window.api?.workflow?.onTicketChangedV2?.(() => {
      void read()
    })
    return () => {
      generation.current += 1
      stop?.()
    }
  }, [read])
  return (
    <div className="space-y-1">
      {target ? (
        <DashboardOperationTargetButton target={target} title={runId}>
          {translate('agentStudio.cockpitOperations.openRun', 'Open original run')}
        </DashboardOperationTargetButton>
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {error ?? translate('agentStudio.cockpitOperations.loading', 'Reading original owner…')}
        </p>
      )}
    </div>
  )
}
