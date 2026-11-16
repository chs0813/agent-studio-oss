import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { n8nNativeBridgeCredentialId } from '../../src/main/workflow-n8n/n8n-native-bridge-credential.ts'

export async function verifyN8nAgentWorkflowUi({ page, directory, input }) {
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile, 'Reuse an existing stable test Agent profile')
  const sourceHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.getByLabel('Service URL').fill(input.baseUrl)
  await page.getByLabel('n8n API key', { exact: true }).fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh Agents and bridge', exact: true }).click()
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((candidate) => candidate.id === 'installed-codex-ui-seed')
  assert(agent?.available, 'The existing registered native Agent must be selectable')
  assert(options.bridge.running && options.bridge.capabilities.output)
  const credentialId = n8nNativeBridgeCredentialId(options.bridge.connectionId)
  const createdIds = []
  for (const [index, name] of [
    'Studio Agent template acceptance',
    'Studio Agent credential reuse'
  ].entries()) {
    if (index > 0) {
      await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
    }
    await page.getByLabel('Workflow name', { exact: true }).fill(name)
    await page.getByLabel('Existing Agent', { exact: true }).click()
    await page
      .getByRole('option', { name: `${agent.displayName} · ${agent.system}`, exact: true })
      .click()
    await page
      .getByLabel('Agent task instructions', { exact: true })
      .fill('Summarize the current workspace. Do not edit files.')
    await page.getByRole('listbox').waitFor({ state: 'hidden' })
    await page.getByRole('dialog').evaluate((dialog) => {
      dialog.scrollTop = 0
    })
    await page.screenshot({ path: join(directory, `agent-template-${index}-configured.png`) })
    await page.getByRole('button', { name: 'Create inactive Agent workflow', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).waitFor()
    const workflow = await page.evaluate(async (title) => {
      const list = await window.api.n8nEngine.listWorkflows({ name: title })
      return window.api.n8nEngine.getWorkflow(list.data[0].id)
    }, name)
    assert.equal(workflow.active, false)
    const identity = workflow.nodes.find((node) => node.name === 'Native task identity')
    assert(
      identity.parameters.assignments.assignments.some(
        (assignment) => assignment.name === 'managedAgentId' && assignment.value === agent.id
      )
    )
    const submit = workflow.nodes.find((node) => node.name === 'Submit native task')
    assert.equal(submit.credentials.httpHeaderAuth.id, credentialId)
    assert.equal(submit.parameters.authentication, 'genericCredentialType')
    assert.equal(submit.parameters.sendHeaders, undefined)
    assert.equal(
      (
        await page.evaluate(
          (id) => window.api.n8nEngine.listExecutions({ workflowId: id }),
          workflow.id
        )
      ).data.length,
      0
    )
    createdIds.push(workflow.id)
  }
  const credential = await fetch(`${input.baseUrl}/api/v1/credentials/${credentialId}`, {
    headers: { 'X-N8N-API-KEY': input.apiKey }
  })
  assert.equal(credential.status, 200)
  const summary = await credential.json()
  assert.equal(summary.id, credentialId)
  assert.equal(summary.type, 'httpHeaderAuth')
  assert.equal(summary.data, undefined)
  // A read-only status step tests n8n's stored credential against the original bridge.
  // It never submits a task, creates a session or selects a model.
  const probe = await page.evaluate(
    ({ bridgeUrl, id, agentId }) =>
      window.api.n8nEngine.createWorkflow({
        name: 'Native bridge credential status probe',
        settings: { executionOrder: 'v1' },
        nodes: [
          {
            name: 'Start',
            type: 'n8n-nodes-base.manualTrigger',
            typeVersion: 1,
            position: [0, 0],
            parameters: {}
          },
          {
            name: 'Status',
            type: 'n8n-nodes-base.httpRequest',
            typeVersion: 4.4,
            position: [240, 0],
            credentials: { httpHeaderAuth: { id, name: 'Agent Studio native bridge' } },
            parameters: {
              method: 'POST',
              url: `${bridgeUrl}/tasks/status`,
              authentication: 'genericCredentialType',
              genericAuthType: 'httpHeaderAuth',
              sendBody: true,
              specifyBody: 'json',
              jsonBody: JSON.stringify({
                executionId: 'credential-probe',
                nodeId: 'status',
                requestId: 'read-only',
                managedAgentId: agentId
              }),
              options: {
                timeout: 30000,
                response: { response: { fullResponse: true, neverError: true } }
              }
            }
          }
        ],
        connections: { Start: { main: [[{ node: 'Status', type: 'main', index: 0 }]] } }
      }),
    { bridgeUrl: options.bridge.bridgeUrl, id: credentialId, agentId: agent.id }
  )
  const definition = await page.evaluate((id) => window.api.n8nEngine.getWorkflow(id), probe.id)
  const file = join(directory, 'credential-status-probe.json')
  writeFileSync(file, JSON.stringify(definition))
  const run = await runProcess({
    program: process.env.N8N_NODE_PATH,
    args: [process.env.N8N_CLI_PATH, 'execute', `--id=${probe.id}`, '--rawOutput'],
    env: { ...input.probeEnv, N8N_RUNNERS_BROKER_PORT: '0', N8N_LOG_LEVEL: 'info' },
    timeoutMs: 60000,
    terminationBarrier: true
  })
  writeFileSync(join(directory, 'credential-status-probe.private.log'), run.stdout + run.stderr, {
    mode: 0o600
  })
  assert.equal(run.code, 0, 'Original n8n credential status probe')
  // Completed CLI runs may be unsaved. Verify the actual n8n run frame and bridge response,
  // instead of treating an exit code or an absent public history row as the business oracle.
  const opening = run.stdout.lastIndexOf('\n{')
  const closing = run.stdout.lastIndexOf('\n}')
  const result = JSON.parse(
    run.stdout.slice(opening === -1 ? run.stdout.indexOf('{') : opening + 1, closing + 2)
  )
  assert.equal(result.data.resultData.error, undefined)
  const frame = result.data.resultData.runData.Status.at(-1)
  assert.equal(frame.executionStatus, 'success')
  const response = frame.data.main[0][0].json
  assert.equal(response.statusCode, 404)
  assert.deepEqual(response.body, { item: null })
  const queue = new DatabaseSync(join(directory, 'queue.sqlite'), { readOnly: true })
  let nativeQueueItems
  try {
    nativeQueueItems = queue
      .prepare('SELECT count(*) AS total FROM native_chat_queue_items')
      .get().total
  } finally {
    queue.close()
  }
  assert.equal(nativeQueueItems, 0)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), sourceHash)
  await page.screenshot({ path: join(directory, 'agent-template-created.png') })
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  return {
    status: 'passed',
    hidden: true,
    focused: false,
    originalRegisteredAdapters: true,
    managedAgentId: agent.id,
    inactiveWorkflowIds: createdIds,
    credentialId,
    stableCredentialReused: true,
    originalBridgeAuthenticatedStatusProbe: true,
    nativeQueueItems,
    providerCalls: 0,
    newAgentIdentities: 0,
    sourceProfileUnchanged: true,
    controlledWorkspaceFixture: true,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
