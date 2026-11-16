import { describe, expect, it } from 'vitest'
import { buildN8nNativeAgentWorkflow, addN8nHumanApproval } from './n8n-native-task-workflow'
import { addN8nAutomationTrigger, readN8nAutomationTrigger } from './n8n-automation-trigger'

const options = {
  url: 'http://127.0.0.1:9010',
  managedAgentId: 'existing-agent',
  auth: { kind: 'credential' as const, id: 'sealed-bridge', name: 'Studio bridge' },
  workflowId: 'original-flow',
  title: 'Scheduled original Agent',
  prompt: 'Existing task',
  sourceNodeId: 'native-agent',
  engineConnectionId: 'n8n-tag:original'
}

describe('original n8n automation trigger', () => {
  it('keeps the original business approval after native output when combined with automation', () => {
    const draft = buildN8nNativeAgentWorkflow(options)
    addN8nAutomationTrigger(draft, options.auth, 'studio-automation-approved')
    addN8nHumanApproval(draft)
    expect(draft.connections.Start.main[0][0].node).toBe('Automation acknowledgement')
    expect(draft.connections['Read native output'].main[0][0].node).toBe('Human approval')
    expect(draft.connections['Human approval'].main[0][0].node).toBe('Approved?')
  })
  it('keeps native ownership and adds an authenticated original Webhook acknowledgement', () => {
    const draft = buildN8nNativeAgentWorkflow(options)
    addN8nAutomationTrigger(draft, options.auth, 'studio-automation-owned')
    expect(readN8nAutomationTrigger(draft)).toEqual({
      path: 'studio-automation-owned',
      credentialId: 'sealed-bridge'
    })
    expect(draft.nodes.find((node) => node.name === 'Start')).toMatchObject({
      type: 'n8n-nodes-base.webhook',
      credentials: { httpHeaderAuth: { id: 'sealed-bridge' } },
      parameters: { httpMethod: 'POST', authentication: 'headerAuth', responseMode: 'responseNode' }
    })
    expect(draft.connections.Start.main[0][0].node).toBe('Automation acknowledgement')
    expect(draft.connections['Automation acknowledgement'].main[0][0].node).toBe(
      'Native task identity'
    )
    const submit = draft.nodes.find((node) => node.name === 'Submit native task')
    expect(submit?.parameters.jsonBody).toContain("$('Start').first().json.body.studioAutomation")
    expect(submit?.parameters.jsonBody).toContain('automationOrigin')
    expect(submit?.parameters.jsonBody).toContain('Existing task')
  })

  it('refuses unprotected, changed admission and path traversal triggers', () => {
    const draft = buildN8nNativeAgentWorkflow(options)
    expect(readN8nAutomationTrigger(draft)).toBeNull()
    addN8nAutomationTrigger(draft, options.auth, 'studio-automation-owned')
    const submit = draft.nodes.find((node) => node.name === 'Submit native task')
    if (!submit) {
      throw new Error('Missing original native submission')
    }
    submit.parameters.jsonBody = '={{ { text: "bypass" } }}'
    expect(readN8nAutomationTrigger(draft)).toBeNull()
    expect(() => addN8nAutomationTrigger(draft, options.auth, '../other')).toThrow()
  })
})
