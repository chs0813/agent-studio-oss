import { dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'

export const launchRequest = {
  workflowId: 'method',
  version: 4,
  unitId: 'development',
  projectId: 'project',
  title: 'Report',
  goal: 'Deliver report',
  acceptance: 'Reviewed report'
}
export const planHash = `sha256:${'a'.repeat(64)}`
export function ticketFixture(overrides: Partial<StudioTicket> = {}): StudioTicket {
  return dashboardTicket({
    execution: { mode: 'workflow', workflowId: 'method', definitionVersion: 4 },
    ...overrides
  })
}
export function runFixture(id: string): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: id,
    correlationId: 'ticket',
    definitionVersion: 4,
    executionPlanHash: planHash,
    executionAuthority: 'native_orchestration',
    status: 'waiting_approval',
    definition: {
      schemaVersion: 1,
      workflowId: 'method',
      title: 'Report',
      nodes: [
        {
          id: 'gate',
          kind: 'approval',
          title: 'Publish',
          dependsOn: [],
          approvalPrompt: 'Approve?'
        }
      ]
    },
    nodes: [
      {
        nodeId: 'gate',
        kind: 'approval',
        status: 'waiting_approval',
        attempts: 0,
        approvalId: 'native-gate',
        updatedAt: '2026-11-01T00:00:00Z'
      }
    ],
    updatedAt: '2026-11-01T00:00:00Z'
  }
}
export function bindTicket(run: WorkflowRunRecord): StudioTicket {
  return ticketFixture({
    execution: {
      mode: 'workflow',
      workflowId: 'method',
      definitionVersion: 4,
      workflowRunId: run.workflowRunId,
      correlationId: 'ticket',
      executionPlanHash: planHash
    }
  })
}
