import type { StudioWorkflowCreateTicket } from '../../../shared/agent-studio/studio-workflow-execution'

/** UI configuration and original owner references; never execution state or a persisted store. */
export type WorkflowTicketLaunchDraft = {
  request: StudioWorkflowCreateTicket
  workflowRunId: string
  ticketId: string | null
}
