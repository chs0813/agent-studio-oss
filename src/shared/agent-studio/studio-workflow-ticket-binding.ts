import type { StudioTicket } from '../studio-ticket'
import type { WorkflowRunRecord } from './workflow-types'

/** Reference coherence only; execution permission remains with its original owner. */
export function isWorkflowTicketRun(ticket: StudioTicket, run: WorkflowRunRecord): boolean {
  const source = ticket.execution
  return (
    source?.mode === 'workflow' &&
    typeof run.executionPlanHash === 'string' &&
    /^sha256:[a-f0-9]{64}$/.test(run.executionPlanHash) &&
    Number.isInteger(run.definitionVersion) &&
    (run.definitionVersion ?? 0) > 0 &&
    source.workflowRunId === run.workflowRunId &&
    run.correlationId === ticket.ticketId &&
    source.correlationId === run.correlationId &&
    source.workflowId === run.definition.workflowId &&
    source.definitionVersion === run.definitionVersion &&
    source.executionPlanHash === run.executionPlanHash
  )
}
