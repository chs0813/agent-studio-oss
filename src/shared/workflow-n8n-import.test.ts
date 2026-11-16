import { describe, expect, it } from 'vitest'
import { previewN8nWorkflowImport } from './workflow-n8n-import'

const source = {
  name: 'Original template',
  id: 'source-id',
  active: true,
  nodes: [
    {
      name: 'Read',
      type: 'community.reader',
      typeVersion: 2,
      position: [10, 20],
      parameters: { expression: '={{ $json.input }}' },
      credentials: { remoteApi: { id: 'foreign-key', name: 'Source account' } }
    }
  ],
  connections: {},
  settings: { executionOrder: 'v1' },
  staticData: { lastRun: 'previous' },
  pinData: { Read: [{ json: { executionId: 'old-run' } }] }
}

describe('new n8n definition import preview', () => {
  it('preserves graph semantics and declares dependencies without reusing source secrets or run identity', () => {
    const result = previewN8nWorkflowImport(JSON.stringify(source))
    expect(result.workflow.nodes[0]).toMatchObject({
      parameters: source.nodes[0].parameters,
      typeVersion: 2
    })
    expect(result.workflow.nodes[0]).not.toHaveProperty('credentials')
    expect(result.workflow).not.toHaveProperty('staticData')
    expect(result.workflow).not.toHaveProperty('pinData')
    expect(result.workflow).not.toHaveProperty('active')
    expect(result.credentialNeeds).toEqual([{ node: 'Read', types: ['remoteApi'] }])
    expect(result.nodeTypes).toEqual(['community.reader'])
    expect(result.omittedFields).toEqual(['id', 'active', 'staticData', 'pinData'])
  })
  it('rejects Studio graphs and invalid n8n node formats instead of guessing their semantics', () => {
    expect(() => previewN8nWorkflowImport('{"schemaVersion":2,"nodes":[]}')).toThrow()
    expect(() =>
      previewN8nWorkflowImport(JSON.stringify({ ...source, nodes: [{ name: 'bad' }] }))
    ).toThrow()
    expect(() => previewN8nWorkflowImport('[]')).toThrow()
  })
})
