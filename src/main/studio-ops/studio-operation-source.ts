import { isWorkflowTicketRun } from '../../shared/agent-studio/studio-workflow-ticket-binding'
import {
  mergeWorkflowAuthorities,
  readWorkflowAuthority
} from '../workflow/workflow-execution-authority-read'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { N8nEngineStatus } from '../../shared/workflow-n8n-engine-types'
import { readStudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import { projectStudioOperations } from './studio-operation-projection'

export type StudioOperationStore = Partial<
  Pick<Store, 'listAutomations' | 'listAutomationRuns' | 'getWorkflowRuns'>
>
export function readStudioOperations(
  store: StudioOperationStore,
  room: RoomV2Runtime | null,
  n8nStatus?: () => N8nEngineStatus
) {
  const ready = room?.getStatus().ready === true
  const owner = readStudioOrchestrationOwner()
  let n8n: { configured: boolean } | null = null
  try {
    const status = n8nStatus?.()
    if (status) {
      n8n = { configured: status.settings !== null && status.hasCredential }
    }
  } catch {
    /* An unavailable configuration reader is never service health evidence. */
  }
  const tickets = ready ? (room?.tickets?.list() ?? []) : []
  const legacy = store.getWorkflowRuns?.() ?? []
  let workflowRuns: WorkflowRunRecord[] = []
  let workflowConflict = false
  try {
    workflowRuns = mergeWorkflowAuthorities(legacy, owner?.reviewExecutionAuthority.list() ?? [])
  } catch {
    workflowConflict = true
  }
  const operations = projectStudioOperations({
    automations: store.listAutomations?.() ?? [],
    runs: store.listAutomationRuns?.() ?? [],
    tickets,
    n8n,
    workflowRuns,
    readWorkflow: (id) => {
      if (workflowConflict) {
        throw new Error('workflow_execution_authority_conflict')
      }
      const ticket = tickets.find((item) => item.ticketId === id)
      if (!ticket || ticket.execution?.mode !== 'workflow' || !ticket.execution.workflowRunId) {
        return null
      }
      const runId = ticket.execution.workflowRunId
      const run = readWorkflowAuthority(
        legacy.find((item) => item.workflowRunId === runId) ?? null,
        owner?.reviewExecutionAuthority.get(runId) ?? null
      )
      if (!run || !isWorkflowTicketRun(ticket, run)) {
        throw new Error('workflow_ticket_binding_unverified')
      }
      const native =
        run.executionAuthority === 'native_orchestration'
          ? owner?.workflowRuns?.readTicketExecution(id)
          : null
      return { run, ...(native?.startedAt ? { startedAt: native.startedAt } : {}) }
    }
  })
  if (workflowConflict) {
    operations.unavailable.push('workflow:authority_conflict')
  }
  if (!store.listAutomations || !store.listAutomationRuns) {
    operations.unavailable.push('automations:owner_unavailable')
  }
  if (!ready || !room?.tickets) {
    operations.unavailable.push('workflow:owner_unavailable', 'external:owner_unavailable')
  }
  if (!owner?.reviewExecutionAuthority) {
    operations.unavailable.push('workflow:execution_owner_unavailable')
  }
  if (!n8n) {
    operations.unavailable.push('n8n:configuration_unavailable')
  }
  return operations
}
