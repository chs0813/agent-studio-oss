import { describe, expect, it } from 'vitest'
import { buildWorkflowReferenceGraph } from './workflow-reference-graph'
import type { WorkflowRunRecord } from './workflow-types'

const run = (
  bindings: Record<string, unknown>,
  nodes = [
    {
      nodeId: 'source',
      kind: 'task',
      status: 'completed',
      attempts: 1,
      resultRefs: [
        {
          schemaVersion: 1,
          refId: 'r1',
          scope: { kind: 'workflow_run', id: 'run-1' },
          kind: 'workflow_output',
          workflowRunId: 'run-1',
          nodeId: 'source'
        }
      ],
      artifactRefs: [],
      valueRefs: [],
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    {
      nodeId: 'target',
      kind: 'task',
      status: 'queued',
      attempts: 0,
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ] as WorkflowRunRecord['nodes']
): WorkflowRunRecord => ({
  schemaVersion: 1,
  workflowRunId: 'run-1',
  correlationId: 'corr-1',
  status: 'running',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow-1',
    title: 'Test',
    nodes: [
      {
        id: 'source',
        kind: 'task',
        title: 'Source',
        dependsOn: [],
        task: {
          workspaceId: 'workspace-1',
          targetAgentId: 'agent-1',
          prompt: 'source',
          maxAttempts: 1
        }
      },
      {
        id: 'target',
        kind: 'task',
        title: 'Target',
        dependsOn: ['source'],
        task: {
          workspaceId: 'workspace-1',
          targetAgentId: 'agent-1',
          prompt: 'target',
          maxAttempts: 1,
          bindings
        }
      }
    ]
  },
  nodes,
  updatedAt: '2026-01-01T00:00:00.000Z'
})

describe('buildWorkflowReferenceGraph', () => {
  it('shows only explicit node output edges and reference counts', () => {
    const graph = buildWorkflowReferenceGraph(
      run({
        input: { kind: 'node_output', nodeId: 'source', port: 'text', path: '$.text' },
        note: 'not a ref'
      })
    )
    expect(graph.edges).toEqual([
      {
        fromNodeId: 'source',
        toNodeId: 'target',
        bindingPath: 'bindings.input',
        path: '$.text',
        port: 'text'
      }
    ])
    expect(graph.countsByNodeId.get('source')).toEqual({ result: 1, artifact: 0, value: 0 })
  })

  it('does not invent a link from arbitrary strings', () => {
    expect(buildWorkflowReferenceGraph(run({ input: 'source' })).edges).toEqual([])
  })
})
