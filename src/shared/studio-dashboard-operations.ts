import type { AutomationRunStatus } from './automations-types'
import type {
  WorkflowNodeKind,
  WorkflowNodeStatus,
  WorkflowRunStatus
} from './agent-studio/workflow-types'
import type { StudioPendingActionTarget } from './studio-pending-actions'
import type { StudioExternalWritebackAttempt } from './studio-external-task-writeback'

export type StudioDashboardAutomationRun = {
  automationId: string
  runId: string
  status: AutomationRunStatus
  scheduledFor: number
  target: StudioPendingActionTarget
}
export type StudioDashboardAutomation = {
  automationId: string
  name: string
  enabled: boolean
  nextRunAt: number | null
  lastRun: {
    runId: string
    status: AutomationRunStatus
    scheduledFor: number
    target: StudioPendingActionTarget
  } | null
  target: StudioPendingActionTarget
}
export type StudioDashboardWorkflow = {
  ticketId: string | null
  verification: 'bound' | 'unverified'
  roomId: string | null
  runId: string
  name: string
  status: WorkflowRunStatus
  startedAt: string | null
  updatedAt: string
  nodes: {
    nodeId: string
    kind: WorkflowNodeKind
    status: WorkflowNodeStatus
    attempts: number
    failureReason: string | null
    target: StudioPendingActionTarget | null
  }[]
  target: StudioPendingActionTarget | null
}
export type StudioDashboardExternalWriteback = {
  ticketId: string
  roomId: string
  attemptId: string
  status: StudioExternalWritebackAttempt['status']
  blocker: string | null
  updatedAt: string
  receiptId: string | null
  target: StudioPendingActionTarget
}
export type StudioDashboardOperations = {
  automations: StudioDashboardAutomation[]
  automationRuns: StudioDashboardAutomationRun[]
  workflows: StudioDashboardWorkflow[]
  externalWritebacks: StudioDashboardExternalWriteback[]
  n8n: {
    configuration: 'configured' | 'unconfigured' | 'unavailable'
    verification: 'unverified'
    lastCall: {
      source: 'automation' | 'workflow'
      automationId: string | null
      runId: string
      executionId: string
      status: AutomationRunStatus | WorkflowRunStatus
      startedAt: number | string | null
    } | null
  }
  unavailable: string[]
}
