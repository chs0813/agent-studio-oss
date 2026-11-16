import {
  WorkflowNodeRunSchema,
  WorkflowRunRecordSchema,
  type WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'

export function reviewReadRun(inputNodes: unknown[]): WorkflowRunRecord {
  const nodes = inputNodes.map((node) => {
    if (typeof node !== 'object' || node === null) {
      throw new Error('Review node must be an object')
    }
    return WorkflowNodeRunSchema.parse({
      kind: 'task',
      status: 'completed',
      attempts: 1,
      updatedAt: '2026-09-30T00:00:01.000Z',
      ...node
    })
  })
  return WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId: 'run-1',
    correlationId: 'correlation-1',
    status: 'completed',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Accepted artifact read fixture',
      nodes: nodes.map((node) => ({
        id: node.nodeId,
        kind: node.kind,
        title: node.nodeId,
        dependsOn: [],
        task: { workspaceId: 'workspace-1', targetAgentId: 'agent-1', prompt: 'Read fixture' }
      }))
    },
    nodes,
    updatedAt: '2026-09-30T00:00:01.000Z'
  })
}
