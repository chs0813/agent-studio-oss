import { describe, expect, it } from 'vitest'
import {
  WorkflowReviewRunBindingSchema,
  WorkflowReviewContractIpcCreateRequestSchema
} from '../../shared/agent-studio/workflow-review-contract'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { resolveWorkflowReviewRunBinding } from './workflow-review-run-binding'

const request = WorkflowReviewContractIpcCreateRequestSchema.parse({
  contractId: 'contract',
  workflowRunId: 'run',
  workflowId: 'workflow',
  roomId: 'room',
  participantAgentIds: { executor: 'executor', reviewer: 'reviewer' },
  draftRefId: 'draft',
  createdAt: '2026-09-27T12:00:00.000Z'
})
const run = WorkflowRunRecordSchema.parse({
  schemaVersion: 1,
  workflowRunId: 'run',
  correlationId: 'correlation',
  definitionVersion: 2,
  executionPlanHash: `sha256:${'a'.repeat(64)}`,
  executionAuthority: 'native_orchestration',
  status: 'running',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow',
    title: 'Workflow',
    nodes: [
      {
        id: 'node',
        kind: 'task',
        title: 'Task',
        dependsOn: [],
        task: { workspaceId: 'workspace', targetAgentId: 'executor', prompt: 'do work' }
      }
    ]
  },
  nodes: [
    {
      nodeId: 'node',
      kind: 'task',
      status: 'running',
      attempts: 1,
      taskId: 'native-task',
      runId: 'native-run',
      updatedAt: '2026-09-27T12:00:00.000Z'
    }
  ],
  updatedAt: '2026-09-27T12:00:00.000Z'
})

const identity = WorkflowReviewRunBindingSchema.parse({
  executionAuthority: 'native_orchestration',
  nativeRunId: 'native-run',
  correlationId: 'correlation',
  definitionVersion: 2,
  executionPlanHash: run.executionPlanHash
})

describe('workflow review native run binding', () => {
  it('keeps explicit n8n authority and requires the same original engine execution identity', () => {
    const n8nExecution = {
      engineConnectionId: 'engine',
      workflowId: 'original-flow',
      versionId: '11111111-1111-4111-8111-111111111111',
      executionId: 'original-execution'
    }
    const candidate = WorkflowRunRecordSchema.parse({
      ...run,
      executionAuthority: 'n8n',
      n8nExecution
    })
    const native = {
      nativeRunId: identity.nativeRunId,
      correlationId: identity.correlationId,
      definitionVersion: identity.definitionVersion,
      executionPlanHash: identity.executionPlanHash
    }
    expect(
      resolveWorkflowReviewRunBinding(request, candidate, { ...native, n8nExecution })
    ).toEqual({ ...native, executionAuthority: 'n8n', n8nExecution })
    expect(() => resolveWorkflowReviewRunBinding(request, candidate, native)).toThrow(
      'workflow_review_native_binding_invalid'
    )
    expect(() =>
      resolveWorkflowReviewRunBinding(request, candidate, {
        ...native,
        n8nExecution: { ...n8nExecution, executionId: 'other' }
      })
    ).toThrow('workflow_review_native_binding_invalid')
  })
  it('freezes native identity without requiring the independent reviewer in the execution graph', () => {
    expect(resolveWorkflowReviewRunBinding(request, run, identity)).toEqual({
      executionAuthority: 'native_orchestration',
      nativeRunId: 'native-run',
      correlationId: 'correlation',
      definitionVersion: 2,
      executionPlanHash: run.executionPlanHash
    })
  })
  it('rejects missing and legacy runs', () => {
    expect(() => resolveWorkflowReviewRunBinding(request, null, null)).toThrow(
      'workflow_review_run_not_found'
    )
    expect(() =>
      resolveWorkflowReviewRunBinding(request, { ...run, executionAuthority: undefined }, null)
    ).toThrow('workflow_review_native_authority_required')
  })
  it('rejects mismatched run, workflow and executor without mutating inputs', () => {
    for (const change of [{ workflowRunId: 'other' }, { workflowId: 'other' }]) {
      expect(() =>
        resolveWorkflowReviewRunBinding({ ...request, ...change }, run, identity)
      ).toThrow('workflow_review_run_identity_mismatch')
    }
    expect(() =>
      resolveWorkflowReviewRunBinding(
        { ...request, participantAgentIds: { ...request.participantAgentIds, executor: 'other' } },
        run,
        identity
      )
    ).toThrow('workflow_review_executor_not_in_run')
    expect(request.participantAgentIds.executor).toBe('executor')
  })
  it('rejects incomplete or inconsistent native identity and plan certification', () => {
    for (const node of [
      { ...run.nodes[0], runId: undefined },
      { ...run.nodes[0], taskId: undefined }
    ]) {
      expect(() =>
        resolveWorkflowReviewRunBinding(request, { ...run, nodes: [node] }, identity)
      ).toThrow('workflow_review_native_binding_invalid')
    }
    expect(() =>
      resolveWorkflowReviewRunBinding(
        request,
        {
          ...run,
          nodes: [run.nodes[0], { ...run.nodes[0], nodeId: 'other', runId: 'other-native' }]
        },
        identity
      )
    ).toThrow('workflow_review_native_binding_invalid')
    for (const change of [{ definitionVersion: undefined }, { executionPlanHash: undefined }]) {
      expect(() =>
        resolveWorkflowReviewRunBinding(request, { ...run, ...change }, identity)
      ).toThrow()
    }
  })
})
