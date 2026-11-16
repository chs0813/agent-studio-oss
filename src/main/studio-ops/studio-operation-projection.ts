import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import type { StudioDashboardOperations } from '../../shared/studio-dashboard-operations'
import type {
  StudioPendingActionCandidate,
  StudioPendingActionTarget
} from '../../shared/studio-pending-actions'

type OperationTicket = {
  ticketId: string
  dispatch?: { roomId: string } | null
  source?: { kind: string }
  execution?: { mode: string; workflowRunId?: string | null }
  externalWritebacks?: StudioExternalWritebackAttempt[]
}
export type StudioOperationSources = {
  automations: readonly Pick<Automation, 'id' | 'name' | 'enabled' | 'nextRunAt'>[]
  runs: readonly Pick<
    AutomationRun,
    'id' | 'automationId' | 'status' | 'scheduledFor' | 'createdAt' | 'startedAt' | 'n8nExecution'
  >[]
  tickets: readonly OperationTicket[]
  workflowRuns?: readonly WorkflowRunRecord[]
  readWorkflow: (ticketId: string) => { run: WorkflowRunRecord; startedAt?: string } | null
  n8n: { configured: boolean } | null
}

export function projectStudioOperations(input: StudioOperationSources): StudioDashboardOperations {
  const result: StudioDashboardOperations = {
    automationRuns: [],
    automations: [],
    workflows: [],
    externalWritebacks: [],
    n8n: {
      configuration: input.n8n
        ? input.n8n.configured
          ? 'configured'
          : 'unconfigured'
        : 'unavailable',
      verification: 'unverified',
      lastCall: null
    },
    unavailable: []
  }
  const runs = [...input.runs].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
  result.automationRuns = runs.map((run) => ({
    automationId: run.automationId,
    runId: run.id,
    status: run.status,
    scheduledFor: run.scheduledFor,
    target: { kind: 'automation', automationId: run.automationId, runId: run.id, hostId: 'local' }
  }))
  for (const automation of input.automations) {
    const latest = runs.find((run) => run.automationId === automation.id)
    // The original local Store owns this history even when the execution target was SSH.
    const target: StudioPendingActionTarget = {
      kind: 'automation',
      automationId: automation.id,
      hostId: 'local'
    }
    result.automations.push({
      automationId: automation.id,
      name: automation.name,
      enabled: automation.enabled,
      nextRunAt: Number.isFinite(automation.nextRunAt) ? automation.nextRunAt : null,
      target,
      lastRun: latest
        ? {
            runId: latest.id,
            status: latest.status,
            scheduledFor: latest.scheduledFor,
            target: { ...target, runId: latest.id }
          }
        : null
    })
  }
  const n8n = runs.find((run) => run.n8nExecution?.executionId)
  if (n8n?.n8nExecution?.executionId) {
    result.n8n.lastCall = {
      source: 'automation',
      automationId: n8n.automationId,
      runId: n8n.id,
      executionId: n8n.n8nExecution.executionId,
      status: n8n.status,
      startedAt: n8n.startedAt
    }
  }
  for (const ticket of input.tickets) {
    if (ticket.execution?.mode === 'workflow' && ticket.execution.workflowRunId) {
      try {
        // The original workflow owner checks the full ticket/run/plan binding.
        const facts = input.readWorkflow(ticket.ticketId)
        if (!facts) {
          result.unavailable.push(`workflow:${ticket.ticketId}:binding_unverified`)
        } else {
          const run = facts.run
          const target: StudioPendingActionTarget = {
            kind: 'workflow_run',
            ticketId: ticket.ticketId,
            roomId: ticket.dispatch?.roomId ?? null,
            runId: run.workflowRunId
          }
          result.workflows.push({
            ticketId: ticket.ticketId,
            verification: 'bound',
            roomId: target.roomId,
            runId: run.workflowRunId,
            name: run.definition.title,
            status: run.status,
            updatedAt: run.updatedAt,
            startedAt: facts.startedAt ?? null,
            nodes: run.nodes.map((node) => ({
              nodeId: node.nodeId,
              kind: node.kind,
              status: node.status,
              attempts: node.attempts,
              failureReason: node.failureReason ?? null,
              target: { ...target, nodeId: node.nodeId }
            })),
            target
          })
        }
      } catch {
        result.unavailable.push(`workflow:${ticket.ticketId}:binding_unverified`)
      }
    }
    if (ticket.source?.kind !== 'external_issue') {
      continue
    }
    for (const attempt of ticket.externalWritebacks ?? []) {
      if (attempt.action.ticketId !== ticket.ticketId) {
        result.unavailable.push(`external:${ticket.ticketId}:binding_unverified`)
        continue
      }
      if (attempt.status === 'confirmed' && !attempt.receipt) {
        result.unavailable.push(`external:${attempt.action.attemptId}:receipt_unverified`)
      }
      result.externalWritebacks.push({
        ticketId: ticket.ticketId,
        roomId: attempt.action.roomId,
        attemptId: attempt.action.attemptId,
        status: attempt.status,
        blocker: attempt.blocker ?? null,
        updatedAt: attempt.updatedAt,
        receiptId: attempt.receipt?.id ?? null,
        target: { kind: 'ticket', ticketId: ticket.ticketId, roomId: attempt.action.roomId }
      })
    }
  }
  for (const run of input.workflowRuns ?? []) {
    if (result.workflows.some((item) => item.runId === run.workflowRunId)) {
      continue
    }
    result.workflows.push({
      ticketId: null,
      roomId: null,
      verification: 'unverified',
      runId: run.workflowRunId,
      name: run.definition.title,
      status: run.status,
      updatedAt: run.updatedAt,
      startedAt: null,
      target: null,
      nodes: run.nodes.map((node) => ({
        nodeId: node.nodeId,
        kind: node.kind,
        status: node.status,
        attempts: node.attempts,
        failureReason: node.failureReason ?? null,
        target: null
      }))
    })
    result.unavailable.push(`workflow_run:${run.workflowRunId}:ticket_binding_unverified`)
  }
  const n8nWorkflow = [...(input.workflowRuns ?? [])]
    .filter((run) => run.n8nExecution)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
  if (n8nWorkflow?.n8nExecution && (!n8n || Date.parse(n8nWorkflow.updatedAt) > n8n.createdAt)) {
    result.n8n.lastCall = {
      source: 'workflow',
      automationId: null,
      runId: n8nWorkflow.workflowRunId,
      executionId: n8nWorkflow.n8nExecution.executionId,
      status: n8nWorkflow.status,
      startedAt: null
    }
  }
  return result
}

export function pendingStudioOperations(
  operations: StudioDashboardOperations
): StudioPendingActionCandidate[] {
  const candidates: StudioPendingActionCandidate[] = []
  for (const automation of operations.automations) {
    if (automation.lastRun?.status !== 'skipped_needs_interactive_auth') {
      continue
    }
    candidates.push({
      id: `automation:${automation.lastRun.runId}`,
      priority: 'blocking',
      actor: automation.name,
      location: automation.automationId,
      summary: 'automation_interactive_auth_required',
      createdAt: Number.isFinite(automation.lastRun.scheduledFor)
        ? new Date(automation.lastRun.scheduledFor).toISOString()
        : null,
      target: automation.lastRun.target
    })
  }
  for (const attempt of operations.externalWritebacks) {
    const missingReceipt = attempt.status === 'confirmed' && attempt.receiptId === null
    if (attempt.status !== 'blocked' && attempt.status !== 'unverifiable' && !missingReceipt) {
      continue
    }
    candidates.push({
      id: `external:${attempt.attemptId}`,
      priority: 'blocking',
      actor: attempt.ticketId,
      location: attempt.roomId,
      summary: missingReceipt
        ? 'external_writeback_receipt_unverified'
        : `external_writeback_${attempt.status}`,
      createdAt: attempt.updatedAt,
      target: attempt.target
    })
  }
  return candidates
}
