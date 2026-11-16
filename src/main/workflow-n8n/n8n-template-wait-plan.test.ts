import { expect, it } from 'vitest'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { planN8nTemplateWaits } from './n8n-template-wait-plan'
import type { N8nWorkflowDetail } from '../../shared/workflow-n8n-engine-types'

const scope = {
  connectionId: '00000000-0000-4000-8000-000000000001',
  engineConnectionId: 'original-engine',
  credentialId: 'bridge',
  bridgeUrl: 'http://127.0.0.1:3210'
}
function fixture(sourceNodeId = 'studio-native-agent'): N8nWorkflowDetail {
  const generated = buildN8nNativeAgentWorkflow({
    url: scope.bridgeUrl,
    auth: { kind: 'credential', id: scope.credentialId, name: 'Original bridge' },
    workflowId: 'original',
    title: 'Original',
    prompt: 'Original',
    managedAgentId: 'agent',
    engineConnectionId: scope.engineConnectionId,
    sourceNodeId
  })
  return {
    ...generated,
    nodes: generated.nodes.map((node) =>
      node.name === 'Await native receipt'
        ? { ...node, parameters: { amount: 1, unit: 'seconds' } }
        : node
    )
  }
}
const edit = (
  workflow: N8nWorkflowDetail,
  name: string,
  change: (node: N8nWorkflowDetail['nodes'][number]) => void
) => {
  const node = workflow.nodes.find((node) => node.name === name)
  if (!node) {
    throw new Error('fixture_node_missing')
  }
  change(node)
}
it.each([
  'missing_receipt',
  'disconnected',
  'foreign_engine',
  'webhook_wait',
  'unknown_interval',
  'foreign_route',
  'missing_credential',
  'malformed_identity'
] as const)('refuses the %s chain without changing its native template', (kind) => {
  const workflow = fixture()
  if (kind === 'missing_receipt') {
    workflow.nodes = workflow.nodes.filter((node) => node.name !== 'Read native receipt')
  }
  if (kind === 'disconnected') {
    delete workflow.connections['Submit native task']
  }
  if (kind === 'webhook_wait') {
    edit(workflow, 'Await native receipt', (node) => {
      node.parameters.resume = 'webhook'
    })
  }
  if (kind === 'unknown_interval') {
    edit(workflow, 'Await native receipt', (node) => {
      node.parameters.amount = '={{ $json.delay }}'
    })
  }
  if (kind === 'foreign_route') {
    edit(workflow, 'Read native receipt', (node) => {
      node.parameters.url = 'https://external.example/tasks/status'
    })
  }
  if (kind === 'missing_credential') {
    edit(workflow, 'Submit native task', (node) => {
      delete node.credentials
    })
  }
  if (kind === 'malformed_identity') {
    edit(workflow, 'Native task identity', (node) => {
      node.parameters.assignments = {}
    })
  }
  const before = JSON.stringify(workflow)
  const currentScope =
    kind === 'foreign_engine' ? { ...scope, engineConnectionId: 'another-engine' } : scope
  expect(() => planN8nTemplateWaits(workflow, currentScope)).toThrow('n8n_template_not_recognized')
  expect(JSON.stringify(workflow)).toBe(before)
})
it('recognizes the original imported source marker without depending on display names', () => {
  const workflow = fixture('imported-job')
  edit(workflow, 'Start', (node) => {
    node.notes = JSON.stringify({
      studioSource: { schemaVersion: 2, sourceNodeId: 'imported-job' }
    })
  })
  expect(planN8nTemplateWaits(workflow, scope).waits).toEqual([
    { node: 'Await native receipt', seconds: 1 }
  ])
  edit(workflow, 'Start', (node) => {
    node.notes = 'unrelated notes'
  })
  expect(() => planN8nTemplateWaits(workflow, scope)).toThrow('n8n_template_not_recognized')
})
it('converts short minute waits but preserves already durable intervals and unrelated waits', () => {
  const workflow = fixture()
  edit(workflow, 'Await native receipt', (node) => {
    node.parameters = { resume: 'timeInterval', amount: 1, unit: 'minutes' }
  })
  expect(planN8nTemplateWaits(workflow, scope).waits).toEqual([
    { node: 'Await native receipt', seconds: 60 }
  ])
  edit(workflow, 'Await native receipt', (node) => {
    node.parameters.amount = 2
  })
  workflow.settings.saveExecutionProgress = true
  expect(planN8nTemplateWaits(workflow, scope)).toEqual({ waits: [], enableProgress: false })
})
