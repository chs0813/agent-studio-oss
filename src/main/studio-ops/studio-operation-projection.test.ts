import { StudioExternalWritebackAttemptSchema } from '../../shared/studio-external-task-writeback'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { expect, it } from 'vitest'
import { projectStudioOperations, pendingStudioOperations } from './studio-operation-projection'

const definition = { id: 'schedule', name: 'Original', enabled: true, nextRunAt: 100 }
const run = {
  id: 'attempt',
  automationId: 'schedule',
  status: 'skipped_needs_interactive_auth' as const,
  scheduledFor: 20,
  createdAt: 20,
  startedAt: null,
  n8nExecution: null
}
it('projects original scheduling and only actionable auth failures without inferring n8n health', () => {
  const result = projectStudioOperations({
    automations: [definition],
    runs: [run],
    tickets: [],
    readWorkflow: () => null,
    n8n: { configured: true }
  })
  expect(result.automations[0]).toMatchObject({
    nextRunAt: 100,
    lastRun: {
      runId: 'attempt',
      target: { kind: 'automation', automationId: 'schedule', runId: 'attempt', hostId: 'local' }
    }
  })
  expect(result.n8n).toEqual({
    configuration: 'configured',
    verification: 'unverified',
    lastCall: null
  })
  expect(pendingStudioOperations(result)).toHaveLength(1)
  expect(
    pendingStudioOperations(
      projectStudioOperations({
        automations: [definition],
        runs: [{ ...run, status: 'dispatch_failed' }],
        tickets: [],
        readWorkflow: () => null,
        n8n: null
      })
    )
  ).toEqual([])
})
it('does not fabricate workflow targets when the original binding reader rejects or has no record', () => {
  const ticket = {
    ticketId: 'ticket',
    dispatch: { roomId: 'room' },
    execution: { mode: 'workflow' as const, workflowRunId: 'run' },
    source: { kind: 'user' as const }
  }
  const result = projectStudioOperations({
    automations: [],
    runs: [],
    tickets: [ticket],
    readWorkflow: () => {
      throw new Error('binding_mismatch')
    },
    n8n: null
  })
  expect(result.workflows).toEqual([])
  expect(result.unavailable).toContain('workflow:ticket:binding_unverified')
})

it('keeps external human verification pending but never infers approval or confirmation from Tasks cache', () => {
  const attempt = StudioExternalWritebackAttemptSchema.parse({
    action: {
      kind: 'external_task_writeback',
      ticketId: 'ticket',
      roomId: 'room',
      attemptId: '550e8400-e29b-41d4-a716-446655440000',
      sourceHash: '0'.repeat(64),
      deliveryHash: '0'.repeat(64),
      actionHash: '0'.repeat(64)
    },
    source: {
      kind: 'external_issue',
      context: {
        kind: 'task-source',
        provider: 'linear',
        projectId: 'fixture',
        hostId: 'local',
        providerIdentity: { provider: 'linear', workspaceId: 'fixture' }
      },
      item: { kind: 'issue', id: 'fixture' },
      providerItemId: 'fixture',
      url: 'https://linear.example/fixture'
    },
    intent: { kind: 'comment', summary: 'Synthetic projection fixture' },
    body: 'Synthetic projection fixture',
    status: 'unverifiable',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z'
  })
  const input = {
    automations: [],
    runs: [],
    tickets: [
      { ticketId: 'ticket', source: { kind: 'external_issue' }, externalWritebacks: [attempt] }
    ],
    readWorkflow: () => null,
    n8n: null
  }
  const result = projectStudioOperations(input)
  expect(result.externalWritebacks[0]).toMatchObject({
    status: 'unverifiable',
    receiptId: null,
    target: { kind: 'ticket', ticketId: 'ticket', roomId: 'room' }
  })
  expect(pendingStudioOperations(result)).toHaveLength(1)
  attempt.status = 'sending'
  expect(pendingStudioOperations(projectStudioOperations(input))).toEqual([])
  attempt.status = 'confirmed'
  const missing = projectStudioOperations(input)
  expect(missing.unavailable).toContain(`external:${attempt.action.attemptId}:receipt_unverified`)
  expect(pendingStudioOperations(missing)[0]?.summary).toBe('external_writeback_receipt_unverified')
})
it('projects a verified queued run/node target without inventing a provider session', () => {
  const run = WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId: 'run',
    correlationId: 'ticket',
    status: 'queued',
    definition: {
      schemaVersion: 1,
      workflowId: 'method',
      title: 'Method',
      nodes: [{ id: 'node', kind: 'task', title: 'Task' }]
    },
    nodes: [
      {
        nodeId: 'node',
        kind: 'task',
        status: 'queued',
        attempts: 0,
        updatedAt: '2026-11-01T00:00:00Z'
      }
    ],
    updatedAt: '2026-11-01T00:00:00Z'
  })
  const result = projectStudioOperations({
    automations: [],
    runs: [],
    tickets: [
      { ticketId: 'ticket', dispatch: null, execution: { mode: 'workflow', workflowRunId: 'run' } }
    ],
    readWorkflow: () => ({ run }),
    n8n: null
  })
  expect(result.workflows[0]?.nodes[0]?.target).toEqual({
    kind: 'workflow_run',
    ticketId: 'ticket',
    roomId: null,
    runId: 'run',
    nodeId: 'node'
  })
  expect(JSON.stringify(result)).not.toContain('sessionId')
})
