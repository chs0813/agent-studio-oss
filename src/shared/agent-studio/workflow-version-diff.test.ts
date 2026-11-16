import { describe, expect, it } from 'vitest'

import { diffWorkflowVersions } from './workflow-version-diff'
import type { WorkflowDefinitionV2Record } from './workflow-v2-types'

function record(
  version: number,
  overrides: Partial<WorkflowDefinitionV2Record['definition']> = {}
) {
  return {
    definition: {
      schemaVersion: 2 as const,
      workflowId: 'workflow-a',
      version,
      lifecycle: 'published' as const,
      title: 'Review',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      nodes: [
        { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
        { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
      ],
      edges: [],
      createdAt: '2026-09-15T00:00:00.000+08:00',
      updatedAt: '2026-09-15T00:00:00.000+08:00',
      ...overrides
    },
    planHash: `sha256:${'a'.repeat(64)}`
  } satisfies WorkflowDefinitionV2Record
}

describe('diffWorkflowVersions', () => {
  it('reports schema, node and plan changes without exposing prompt content', () => {
    const from = record(1)
    const to = record(2, {
      title: 'Review v2',
      inputSchema: { type: 'object', properties: { topic: { type: 'string' } } },
      nodes: [
        ...from.definition.nodes,
        { id: 'task', type: 'agent_task', typeVersion: 1, title: 'Review task', config: {} }
      ]
    })
    const diff = diffWorkflowVersions(from, to)
    expect(diff).toMatchObject({
      fromVersion: 1,
      toVersion: 2,
      titleChanged: true,
      inputSchemaChanged: true,
      outputSchemaChanged: false,
      planHashChanged: false,
      addedNodeIds: ['task'],
      removedNodeIds: [],
      changedNodeIds: []
    })
  })
})
