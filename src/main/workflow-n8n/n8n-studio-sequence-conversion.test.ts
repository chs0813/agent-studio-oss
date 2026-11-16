import { describe, expect, it } from 'vitest'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { studioSequenceSource } from './n8n-studio-sequence.fixture'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'

const connection = {
  url: 'http://127.0.0.1:1234',
  engineConnectionId: 'original-engine',
  credential: { kind: 'credential' as const, id: 'bridge', name: 'Bridge' }
}
describe('sequential Studio sources through the original n8n compiler consumer', () => {
  it('preserves ordered tasks, two distinct human waits, prompts and source provenance', () => {
    const source = studioSequenceSource()
    const before = structuredClone(source)
    const converted = convertStudioNativeLinearFlow(source, connection)
    const flow = converted.draft
    expect(source).toEqual(before)
    expect(flow.nodes.filter((node) => node.type === 'n8n-nodes-base.manualTrigger')).toHaveLength(
      1
    )
    expect(flow.nodes.filter((node) => node.parameters.resume === 'webhook')).toHaveLength(2)
    expect(flow.nodes.find((node) => node.name === 'Human approval')?.notes).toBe(
      'Human confirmation required: approve-design'
    )
    expect(flow.nodes.find((node) => node.name === 'preview: Human approval')?.notes).toBe(
      'Human confirmation required: approve-preview'
    )
    expect(flow.connections['Native result'].main[0][0].node).toBe('preview: Native task identity')
    expect(flow.connections['preview: Native result'].main[0][0].node).toBe(
      'deliver: Native task identity'
    )
    expect(new Set(flow.nodes.map((node) => node.id)).size).toBe(flow.nodes.length)
    expect(converted.tasks.map((task) => task.nodeId)).toEqual([
      'design-table',
      'preview',
      'deliver'
    ])
    addN8nWorkflowTrigger(flow, connection.credential, 'studio-automation-workflow-sequence')
    const submits = flow.nodes.filter((node) => node.name.endsWith('Submit native task'))
    expect(submits).toHaveLength(3)
    for (const node of submits) {
      expect(node.parameters.jsonBody).toContain('workflowOrigin:')
    }
  })

  it('refuses approval expiry instead of dropping its deadline during conversion', () => {
    const source = studioSequenceSource()
    source.nodes[2].config.expiresInMs = 1000
    expect(() => convertStudioNativeLinearFlow(source, connection)).toThrow(
      'approval_expiry_unsupported'
    )
  })

  it('preserves structured output mode for an actual saved-artifact consumer', () => {
    const source = studioSequenceSource()
    source.nodes[3].config.output = {
      mode: 'structured',
      source: 'artifact_json',
      schema: {
        type: 'object',
        required: ['artifactPath'],
        properties: { artifactPath: { type: 'string' } }
      }
    }
    const converted = convertStudioNativeLinearFlow(source, connection)
    const read = converted.draft.nodes.find((node) => node.name === 'preview: Read native output')
    expect(read?.parameters.jsonBody).toContain('artifact_json')
    expect(converted.tasks[1].config.output.mode).toBe('structured')
  })
})
