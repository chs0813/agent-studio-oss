import { describe, expect, it } from 'vitest'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'

function source(): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'easel-content',
    version: 3,
    lifecycle: 'published',
    title: 'Easel content',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: '2026-10-05T00:00:00.000Z',
    updatedAt: '2026-10-05T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'content',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Content',
        config: {
          target: { mode: 'fixed_agent', agentId: 'stable-agent' },
          promptTemplate: 'Read and update content.',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'workspace'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'first',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'content', port: 'input' }
      },
      {
        id: 'last',
        source: { nodeId: 'content', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}
const connection = {
  url: 'http://127.0.0.1:9999',
  credential: { kind: 'credential' as const, id: 'bridge', name: 'Studio bridge' }
}

describe('source-contract validation before creating an inactive n8n migration draft', () => {
  it('preserves Agent identity, prompt, reply reference mode and source version without changing source data', () => {
    const original = source()
    const before = structuredClone(original)
    const result = convertStudioNativeLinearFlow(original, connection)
    expect(original).toEqual(before)
    expect(result.draft.active).toBe(false)
    expect(result.draft.meta).toMatchObject({
      studioSource: {
        workflowId: 'easel-content',
        version: 3,
        sourceNodeId: 'content',
        workspaceId: 'workspace',
        outputMode: 'reply_ref'
      }
    })
    const submit = result.draft.nodes.find((node) => node.name === 'Submit native task')
    const identity = result.draft.nodes.find((node) => node.name === 'Native task identity')
    expect(identity?.parameters.assignments).toMatchObject({
      assignments: [
        { name: 'executionId', value: '={{ $execution.id }}' },
        { name: 'nodeId', value: 'content' },
        { name: 'requestId', value: 'first' },
        { name: 'managedAgentId', value: 'stable-agent' }
      ]
    })
    expect(submit?.parameters.jsonBody).toEqual(
      expect.stringContaining(`$('Native task identity')`)
    )
    expect(submit?.parameters.jsonBody).toEqual(expect.stringContaining('Read and update content.'))
    expect(submit?.credentials).toEqual({ httpHeaderAuth: { id: 'bridge', name: 'Studio bridge' } })
    expect(JSON.stringify(result.draft)).not.toContain('Bearer')
    expect(convertStudioNativeLinearFlow(before, connection).draft).toEqual(result.draft)
  })

  it('refuses unsupported retries instead of silently removing them', () => {
    const original = source()
    original.nodes[1].config = {
      ...original.nodes[1].config,
      retryPolicy: { maxAttempts: 2, backoff: 'bounded_exponential' }
    }
    expect(() => convertStudioNativeLinearFlow(original, connection)).toThrow('config_unsupported')
  })

  it('refuses a broken source edge before creating the target draft', () => {
    const original = source()
    original.edges[0].target.nodeId = 'missing'
    expect(() => convertStudioNativeLinearFlow(original, connection)).toThrow()
  })
})
