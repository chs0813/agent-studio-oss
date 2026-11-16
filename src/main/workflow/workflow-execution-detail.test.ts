import { describe, expect, it } from 'vitest'
import type { TaskBusListResult } from '../../shared/agent-studio/task-bus-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import { buildWorkflowExecutionDetail } from '../../shared/agent-studio/workflow-execution-detail'

const workflow = {
  schemaVersion: 1,
  workflowRunId: 'workflow-run-1',
  correlationId: 'correlation-1',
  status: 'running',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow-1',
    title: 'Research flow',
    nodes: [
      {
        id: 'node-1',
        kind: 'task',
        title: 'Research',
        dependsOn: [],
        task: {
          workspaceId: 'workspace-1',
          targetAgentId: 'agent-1',
          prompt: 'redacted from the projection test',
          maxAttempts: 1
        }
      },
      { id: 'approval-1', kind: 'approval', title: 'Approve', dependsOn: ['node-1'] }
    ]
  },
  nodes: [
    {
      nodeId: 'node-1',
      kind: 'task',
      status: 'running',
      attempts: 1,
      taskId: 'task-1',
      runId: 'native-run-1',
      updatedAt: '2026-09-15T00:00:00.000Z'
    },
    {
      nodeId: 'approval-1',
      kind: 'approval',
      status: 'waiting_approval',
      attempts: 0,
      approvalId: 'approval-1',
      updatedAt: '2026-09-15T00:00:00.000Z'
    }
  ],
  updatedAt: '2026-09-15T00:00:00.000Z'
} satisfies WorkflowRunRecord

const taskBus = {
  enabled: true,
  dispatchEnabled: false,
  generatedAt: '2026-09-15T00:00:01.000Z',
  source: 'studio-task-ledger',
  deliveryModel: 'at-least-once-with-idempotent-consumer',
  tasks: [
    {
      taskKey: 'v2:6:task-1:12:native-run-1',
      taskId: 'task-1',
      runId: 'native-run-1',
      correlationId: 'correlation-1',
      causationId: undefined,
      idempotencyKey: 'idempotency-1',
      workspaceId: 'workspace-1',
      targetAgentId: 'agent-1',
      title: 'Research',
      status: 'running',
      lease: undefined,
      execution: undefined,
      resultRefs: undefined,
      artifactRefs: undefined,
      valueRefs: undefined,
      blockedReason: undefined,
      blockedDiagnostic: undefined,
      updatedAt: '2026-09-15T00:00:01.000Z',
      readOnly: true
    }
  ]
} satisfies TaskBusListResult

describe('buildWorkflowExecutionDetail', () => {
  it('joins node identity to a read-only task projection without exposing prompt text', () => {
    const detail = buildWorkflowExecutionDetail(workflow, taskBus, '2026-09-15T00:00:02.000Z')

    expect(detail.projection).toBe('workflow-execution-detail.v1')
    expect(detail.executionAuthority).toBe('projection_only')
    expect(detail.nodes[0]?.task?.taskId).toBe('task-1')
    expect(detail.nodes[1]?.task).toBeNull()
    expect(detail.nodes[0]?.task).not.toHaveProperty('prompt')
    expect(detail.generatedAt).toBe('2026-09-15T00:00:02.000Z')
  })

  it('keeps a missing task fail-closed instead of guessing an identity', () => {
    const detail = buildWorkflowExecutionDetail(
      { ...workflow, nodes: [{ ...workflow.nodes[0]!, taskId: 'unknown-task' }] },
      taskBus
    )

    expect(detail.nodes[0]?.task).toBeNull()
  })

  // Why this case exists beside the two above: the S3 contract makes "old data is readable" a
  // precondition for withdrawing the legacy entry point, and the cases above each read one
  // authority. This one reads both from the same Task Bus, which is the shape a user actually sees
  // after the routing default flips — a list holding runs written by either engine, each still
  // rendering its own nodes.
  // Why the legacy run needs no stripping: the fixture carries no `executionAuthority`, and the
  // field is a literal for the one non-legacy owner — so "legacy" is expressed by its absence and
  // this fixture already is a legacy record.
  it('reads a legacy run and a native run side by side from one Task Bus', () => {
    const detail = buildWorkflowExecutionDetail(workflow, taskBus)
    const nativeDetail = buildWorkflowExecutionDetail(
      { ...workflow, executionAuthority: 'native_orchestration' },
      taskBus
    )

    expect(detail.executionAuthority).toBe('projection_only')
    expect(detail.nodes[0]?.task?.taskId).toBe('task-1')
    expect(nativeDetail.executionAuthority).toBe('native_orchestration')
    expect(nativeDetail.nodes[0]?.task?.taskId).toBe('task-1')
    // Why the node identity is asserted for both: readability is not just a status field. A run
    // whose nodes no longer join to their tasks would still report an authority and still be
    // unreadable in the way that matters.
    expect(detail.nodes.map((entry) => entry.node.nodeId)).toEqual(
      nativeDetail.nodes.map((entry) => entry.node.nodeId)
    )
  })

  it('preserves native execution ownership when no Task Bus record exists', () => {
    const detail = buildWorkflowExecutionDetail(
      { ...workflow, executionAuthority: 'native_orchestration' },
      { ...taskBus, tasks: [] }
    )

    expect(detail.executionAuthority).toBe('native_orchestration')
    expect(detail.nodes[0]?.task).toBeNull()
  })
})
