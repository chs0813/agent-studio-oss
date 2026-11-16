import { describe, expect, it } from 'vitest'
import { addN8nHumanApproval, buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'

describe('scoped business approval nodes', () => {
  it.each(['design-table', 'preview'])('keeps the %s gate attached to its own output', (label) => {
    const flow = buildN8nNativeAgentWorkflow({
      url: 'http://127.0.0.1:1234',
      managedAgentId: 'existing-agent',
      auth: { kind: 'credential', id: 'bridge', name: 'Bridge' },
      workflowId: 'existing-production',
      title: 'Production',
      prompt: 'Read the existing stage artifacts.',
      sourceNodeId: label,
      nodeLabel: label
    })
    addN8nHumanApproval(flow, label)
    expect(flow.connections[`${label}: Read native output`].main[0][0].node).toBe(
      `${label}: Human approval`
    )
    expect(flow.connections[`${label}: Approved?`].main.map((edges) => edges[0].node)).toEqual([
      `${label}: Read delivery receipt`,
      `${label}: Approval rejected`
    ])
    const delivery = flow.nodes.find((node) => node.name === `${label}: Read delivery receipt`)
    expect(delivery?.parameters.jsonBody).toContain(`${label}: Native task identity`)
    expect(delivery?.parameters.jsonBody).toContain(
      `expectedReceipt: $("${label}: Read native output").first().json.output`
    )
    expect(delivery?.credentials).toEqual({ httpHeaderAuth: { id: 'bridge', name: 'Bridge' } })
    expect(new Set(flow.nodes.map((node) => node.id)).size).toBe(flow.nodes.length)
  })
})
