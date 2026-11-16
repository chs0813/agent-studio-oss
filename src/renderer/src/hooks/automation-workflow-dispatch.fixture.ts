import type { Automation, AutomationRun } from '../../../shared/automations-types'
import {
  WorkflowDefinitionSchema,
  WorkflowRunRecordSchema
} from '../../../shared/agent-studio/workflow-types'

export const retainedAutomation: Automation = {
  id: 'automation-1',
  name: 'Retained workflow',
  prompt: '',
  precheck: null,
  workflowRef: { workflowId: 'workflow-1', version: 2 },
  agentId: 'codex',
  projectId: 'repo-1',
  executionTargetType: 'local',
  executionTargetId: 'local',
  schedulerOwner: 'local_host_service',
  workspaceMode: 'existing',
  workspaceId: 'workspace-1',
  baseBranch: null,
  reuseSession: false,
  timezone: 'UTC',
  rrule: 'FREQ=DAILY',
  dtstart: 1,
  enabled: true,
  nextRunAt: 1,
  missedRunPolicy: 'run_once_within_grace',
  missedRunGraceMinutes: 15,
  createdAt: 1,
  updatedAt: 1
}
export const retainedRun: AutomationRun = {
  id: 'run-1',
  automationId: retainedAutomation.id,
  title: 'Retained run',
  scheduledFor: 1,
  status: 'dispatching',
  trigger: 'manual',
  sessionKind: 'workflow',
  workspaceId: 'workspace-1',
  workspaceDisplayName: 'Workspace',
  workflowRunId: 'retained-owned-run',
  chatSessionId: null,
  terminalSessionId: null,
  terminalPaneKey: null,
  terminalPtyId: null,
  outputSnapshot: null,
  precheckResult: null,
  usage: null,
  error: null,
  startedAt: null,
  dispatchedAt: null,
  createdAt: 1
}
export function retainedWorkflowRun() {
  const definition = WorkflowDefinitionSchema.parse({
    schemaVersion: 1,
    workflowId: 'workflow-1',
    title: 'Retained workflow',
    nodes: [
      {
        id: 'approve',
        kind: 'approval',
        title: 'Approve',
        dependsOn: [],
        approvalPrompt: 'Approve'
      }
    ]
  })
  const updatedAt = new Date().toISOString()
  return WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    definition,
    workflowRunId: 'retained-owned-run',
    correlationId: retainedRun.id,
    definitionVersion: 2,
    status: 'queued',
    nodes: [{ nodeId: 'approve', kind: 'approval', status: 'queued', attempts: 0, updatedAt }],
    updatedAt
  })
}
