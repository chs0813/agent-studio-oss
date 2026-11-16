import { expect, it } from 'vitest'
import { buildCrossSystemWorkflow, crossSystemRoles } from './easel-cross-system-workflow.mjs'

const input = () => ({
  directory: '/tmp/agent-studio-cross-system',
  url: 'http://127.0.0.1:12345',
  auth: { kind: 'credential', id: 'credential', name: 'Test' },
  engineConnectionId: 'test',
  agents: crossSystemRoles.map((role) => ({
    id: role.id,
    system: role.system
  }))
})

it('keeps three distinct native Auto roles in one original n8n graph with actual output bindings', () => {
  const before = process.env.ORCA_MEDIA_PYTHON
  process.env.ORCA_MEDIA_PYTHON = '/existing/python'
  try {
    const flow = buildCrossSystemWorkflow(input())
    expect(flow.nodes.filter((node) => node.type === 'n8n-nodes-base.manualTrigger')).toHaveLength(
      1
    )
    expect(flow.connections['Editorial: Native result'].main[0]?.[0]?.node).toBe(
      'Production: Native task identity'
    )
    expect(flow.connections['Production: Native result'].main[0]?.[0]?.node).toBe(
      'Review: Native task identity'
    )
    expect(JSON.stringify(flow.nodes)).toContain('Editorial: Read native output')
    expect(JSON.stringify(flow.nodes)).toContain('Production: Read native output')
    expect(JSON.stringify(flow.nodes)).toContain('artifact_json')
    expect(JSON.stringify(flow.nodes)).toContain('x-agent-studio-artifact-paths-field')
    expect(JSON.stringify(flow)).not.toContain('openclaw')
    expect(() => buildCrossSystemWorkflow({ ...input(), agents: input().agents.slice(1) })).toThrow(
      'retained native test identity'
    )
  } finally {
    if (before === undefined) {
      delete process.env.ORCA_MEDIA_PYTHON
    } else {
      process.env.ORCA_MEDIA_PYTHON = before
    }
  }
})
