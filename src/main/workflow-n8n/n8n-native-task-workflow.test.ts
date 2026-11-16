import { expect, it } from 'vitest'
import { addN8nHumanApproval, buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'

it('re-reads the original task when n8n retries a cached Native failure node', () => {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'existing-agent',
    auth: { kind: 'credential', id: 'fixture-credential', name: 'Fixture credential' },
    workflowId: 'fixture',
    title: 'Cached failure retry',
    prompt: 'Read only',
    sourceNodeId: 'native'
  })
  const failure = flow.nodes.find((node) => node.name === 'Native failure')
  expect(failure).toMatchObject({
    id: 'stop',
    type: 'n8n-nodes-base.httpRequest',
    parameters: { url: 'http://127.0.0.1:1234/tasks/poll' }
  })
  expect(failure?.parameters.jsonBody).toContain("$('Native task identity').first().json")
  expect(failure?.parameters.jsonBody).not.toContain('$json.item')
  expect(flow.connections['Native failure']).toEqual({
    main: [[{ node: 'Completed?', type: 'main', index: 0 }]]
  })
})

it('instructs artifact JSON output at the shared native-node builder', () => {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'existing-agent',
    auth: { kind: 'credential', id: 'fixture-credential', name: 'Fixture credential' },
    workflowId: 'fixture',
    title: 'Structured native step',
    prompt: 'Write the report.',
    sourceNodeId: 'report',
    output: { mode: 'structured', source: 'artifact_json', schema: { type: 'object' } }
  })
  const body = flow.nodes.find((node) => node.name === 'Submit native task')?.parameters.jsonBody
  expect(body).toEqual(expect.stringContaining('workspace-relative artifactPath'))
  expect(body).toEqual(expect.stringContaining('SHA-256 of its exact final bytes'))
  expect(body).toEqual(expect.stringContaining('no Markdown fences'))
  expect(body).toEqual(expect.stringContaining('not a code-fence label'))
  expect(body).toEqual(expect.stringContaining('Output schema:'))
})

it('keeps an unverified native task waiting for its original receipt rather than declaring failure', () => {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'existing-agent',
    auth: { kind: 'credential', id: 'fixture-credential', name: 'Fixture credential' },
    workflowId: 'fixture',
    title: 'Receipt recovery',
    prompt: 'Read only',
    sourceNodeId: 'native'
  })
  const condition = flow.nodes.find((node) => node.name === 'Still running?')
  expect(condition?.parameters).toMatchObject({
    conditions: {
      conditions: [expect.objectContaining({ rightValue: expect.stringMatching(/unknown/) })]
    }
  })
  expect(flow.connections['Still running?'].main?.[0]?.[0]?.node).toBe('Await native receipt')
})

it('uses an embedded token only for the explicit isolated-test authentication contract', () => {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'existing-agent',
    auth: { kind: 'test_token', token: 'isolated-fixture-token' },
    workflowId: 'fixture',
    title: 'Legacy bridge fixture',
    prompt: 'Read only',
    sourceNodeId: 'native'
  })
  const requests = flow.nodes.filter((node) => node.type === 'n8n-nodes-base.httpRequest')
  expect(requests.length).toBeGreaterThan(0)
  for (const node of requests) {
    expect(node.credentials).toBeUndefined()
    expect(node.parameters).toMatchObject({
      sendHeaders: true,
      headerParameters: {
        parameters: [{ name: 'Authorization', value: 'Bearer isolated-fixture-token' }]
      }
    })
  }
})

it('does not mutate a flow when the business approval gate has no original native-output step', () => {
  const flow = buildN8nNativeAgentWorkflow({
    url: 'http://127.0.0.1:1234',
    managedAgentId: 'existing-agent',
    auth: { kind: 'credential', id: 'fixture-credential', name: 'Fixture credential' },
    workflowId: 'fixture',
    title: 'Invalid gate placement',
    prompt: 'Read only',
    sourceNodeId: 'native'
  })
  flow.nodes = flow.nodes.filter((node) => node.name !== 'Read native output')
  const before = structuredClone(flow)
  expect(() => addN8nHumanApproval(flow)).toThrow('n8n_workflow_native_output_required')
  expect(flow).toEqual(before)
})
