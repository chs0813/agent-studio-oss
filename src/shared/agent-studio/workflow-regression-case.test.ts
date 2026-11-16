import { describe, expect, it } from 'vitest'
import { buildWorkflowRegressionPreview } from './workflow-regression-case'
import type { WorkflowRunRecord } from './workflow-types'

function failedRun(): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: 'run-regression-1',
    correlationId: 'corr-regression-1',
    definitionVersion: 3,
    executionPlanHash: `sha256:${'a'.repeat(64)}`,
    status: 'failed',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-regression-1',
      title: 'Regression workflow',
      nodes: [
        {
          id: 'source',
          kind: 'task',
          title: 'Source',
          dependsOn: [],
          task: {
            workspaceId: 'workspace-1',
            targetAgentId: 'agent-1',
            prompt: 'provider secret must never be copied',
            maxAttempts: 1
          }
        },
        {
          id: 'failed-node',
          kind: 'task',
          title: 'Failed node',
          dependsOn: ['source'],
          task: {
            workspaceId: 'workspace-1',
            targetAgentId: 'agent-1',
            prompt: 'another provider prompt',
            maxAttempts: 2,
            bindings: {
              input: { kind: 'node_output', nodeId: 'source', path: '$.text', port: 'text' },
              arbitrary: 'do not promote this text'
            },
            output: { mode: 'structured' }
          }
        }
      ]
    },
    nodes: [
      {
        nodeId: 'source',
        kind: 'task',
        status: 'completed',
        attempts: 1,
        resultRefs: [],
        artifactRefs: [],
        valueRefs: [],
        updatedAt: '2026-09-15T09:00:00.000+08:00'
      },
      {
        nodeId: 'failed-node',
        kind: 'task',
        status: 'failed',
        attempts: 2,
        failureReason: 'provider returned a private transcript and token',
        resultRefs: [],
        artifactRefs: [
          {
            schemaVersion: 1,
            refId: 'artifact-1',
            kind: 'studio_file',
            scope: { kind: 'task', id: 'task-1' },
            uri: 'file:///workspace/private-report.txt',
            mediaType: 'text/plain',
            sha256: `sha256:${'d'.repeat(64)}`
          }
        ],
        valueRefs: [],
        updatedAt: '2026-09-15T09:01:00.000+08:00'
      }
    ],
    updatedAt: '2026-09-15T09:01:00.000+08:00'
  }
}

describe('workflow regression case preview', () => {
  it('creates a deterministic metadata-only preview without provider text', () => {
    const first = buildWorkflowRegressionPreview(
      failedRun(),
      'failed-node',
      '2026-09-15T09:02:00.000+08:00'
    )
    const second = buildWorkflowRegressionPreview(
      failedRun(),
      'failed-node',
      '2026-09-15T09:03:00.000+08:00'
    )
    expect(first.previewId).toBe(second.previewId)
    expect(first).toMatchObject({
      workflowRunId: 'run-regression-1',
      nodeId: 'failed-node',
      reasonCode: 'node_failed',
      redaction: 'metadata_only',
      containsProviderText: false,
      expected: { outputMode: 'structured' },
      input: {
        references: [
          {
            fromNodeId: 'source',
            bindingPath: 'bindings.input',
            path: '$.text',
            port: 'text'
          }
        ],
        artifacts: [
          {
            refId: 'artifact-1',
            mediaType: 'text/plain',
            sha256: `sha256:${'d'.repeat(64)}`
          }
        ]
      }
    })
    expect(JSON.stringify(first)).not.toContain('provider secret')
    expect(JSON.stringify(first)).not.toContain('private transcript')
    expect(JSON.stringify(first)).not.toContain('private-report.txt')
  })

  it('fails closed for non-failed task nodes and non-task nodes', () => {
    expect(() =>
      buildWorkflowRegressionPreview(
        {
          ...failedRun(),
          nodes: failedRun().nodes.map((node) =>
            node.nodeId === 'failed-node' ? { ...node, status: 'completed' as const } : node
          )
        },
        'failed-node'
      )
    ).toThrow('workflow_regression_not_eligible')
    expect(() => buildWorkflowRegressionPreview(failedRun(), 'source')).toThrow(
      'workflow_regression_not_eligible'
    )
  })
})
