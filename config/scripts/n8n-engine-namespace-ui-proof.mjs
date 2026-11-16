import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { N8nEngineClient } from '../../src/main/workflow-n8n/n8n-engine-client.ts'
import { runOriginalEditor } from './n8n-execution-controls-ui-proof.mjs'

async function poll(read, accept, label) {
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(label)
}

export async function connect(page, input) {
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  const refresh = page.getByRole('button', { name: 'Refresh workflows', exact: true })
  if (await refresh.count()) {
    await refresh.click()
  }
  await page.getByLabel('Service URL', { exact: true }).fill(input.baseUrl)
  await page.getByLabel('n8n API key', { exact: true }).fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  return page.evaluate(() => window.api.n8nEngine.getStatus())
}

async function createAgentWorkflow(page, name) {
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  const previous = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  if (!previous.bridge.running) {
    await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  }
  await page.getByRole('button', { name: 'Refresh Agents and bridge', exact: true }).click()
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((value) => value.id === 'installed-codex-ui-seed')
  assert(agent?.available)
  await page.getByLabel('Workflow name', { exact: true }).fill(name)
  await page.getByLabel('Existing Agent', { exact: true }).click()
  await page
    .getByRole('option', { name: `${agent.displayName} · ${agent.system}`, exact: true })
    .click()
  await page
    .getByLabel('Agent task instructions', { exact: true })
    .fill(
      'Read-only execution identity acceptance. Reply exactly STUDIO_ENGINE_NAMESPACE_OK. Do not use tools, files, commands, or network.'
    )
  await page.getByRole('button', { name: 'Create inactive Agent workflow', exact: true }).click()
  await page.getByRole('button', { name, exact: true }).waitFor()
  const flow = (await page.evaluate((name) => window.api.n8nEngine.listWorkflows({ name }), name))
    .data[0]
  return { flow, bridgeConnectionId: options.bridge.connectionId, managedAgentId: agent.id }
}

async function executeAndRead({ browser, page, input }, created, engineConnectionId) {
  const execution = (await runOriginalEditor({ browser, page, input }, created.flow.id)).data[0]
  const controls = await poll(
    () => page.evaluate((id) => window.api.n8nEngine.getExecutionControls(id), execution.id),
    (value) =>
      value.execution.status === 'success' &&
      value.nativeTask.state === 'known' &&
      value.nativeTask.status === 'completed',
    'Actual scoped native execution missing'
  )
  const snapshot = await new N8nEngineClient(input.baseUrl, input.apiKey).getExecutionSnapshot(
    execution.id
  )
  const frames = snapshot.data?.resultData.runData
  const identity = frames?.['Native task identity']?.[0]?.data?.main[0]?.[0]?.json
  const output = frames?.['Read native output']?.[0]?.data?.main[0]?.[0]?.json?.output
  assert.equal(identity?.engineConnectionId, engineConnectionId)
  assert.equal(output?.queueItemId, controls.nativeTask.id)
  assert.equal(typeof output?.nativeTurnId, 'string')
  assert.equal(typeof output?.resultRef?.refId, 'string')
  return {
    engineConnectionId,
    bridgeConnectionId: created.bridgeConnectionId,
    managedAgentId: created.managedAgentId,
    workflowId: created.flow.id,
    executionId: execution.id,
    nativeTaskId: output.queueItemId,
    nativeTurnId: output.nativeTurnId,
    resultRefId: output.resultRef.refId,
    nativeStatus: controls.nativeTask.status,
    workflowStatus: controls.execution.status
  }
}

/** Two official services, one stable bridge/Agent, deliberately colliding numeric execution IDs. */
export async function verifyN8nEngineNamespaceUi({ browser, page, directory, input }) {
  assert(input.peerEngine, 'Owned second n8n service required')
  await page.waitForFunction(() => Boolean(window.n8nEditorAcceptance), null, { timeout: 30000 })
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile)
  const hash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  const firstStatus = await connect(page, input)
  const first = await executeAndRead(
    { browser, page, input },
    await createAgentWorkflow(page, 'Namespace service A'),
    firstStatus.settings.engineNamespace
  )
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  const reconnectStatus = await connect(page, input)
  assert.equal(reconnectStatus.settings.engineNamespace, firstStatus.settings.engineNamespace)
  assert.notEqual(reconnectStatus.settings.connectionId, firstStatus.settings.connectionId)
  const restored = await page.evaluate(
    ({ connectionId, executionId }) =>
      window.api.n8nEngine.executions.getControls({ connectionId, executionId }),
    { connectionId: reconnectStatus.settings.connectionId, executionId: first.executionId }
  )
  assert.equal(restored.nativeTask.id, first.nativeTaskId)
  assert.equal(restored.nativeTask.status, 'completed')
  assert.equal(restored.execution.status, 'success')
  const stale = await page.evaluate(
    async (scope) => {
      try {
        await window.api.n8nEngine.executions.getControls(scope)
        return 'unexpectedly_accepted'
      } catch (error) {
        return String(error)
      }
    },
    { connectionId: firstStatus.settings.connectionId, executionId: first.executionId }
  )
  assert(stale.includes('n8n_execution_connection_changed'))
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  const secondStatus = await connect(page, input.peerEngine)
  assert.notEqual(firstStatus.settings.connectionId, secondStatus.settings.connectionId)
  // The first service consumed #1 in the public stop proof. Consume #1 here without an Agent.
  const seed = await page.evaluate(() =>
    window.api.n8nEngine.createWorkflow({
      name: 'Counter seed',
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
          name: 'Done',
          type: 'n8n-nodes-base.noOp',
          typeVersion: 1,
          position: [240, 0],
          parameters: {}
        }
      ],
      connections: { Start: { main: [[{ node: 'Done', type: 'main', index: 0 }]] } }
    })
  )
  const seedRun = (await runOriginalEditor({ browser, page, input: input.peerEngine }, seed.id))
    .data[0]
  await poll(
    () => page.evaluate((id) => window.api.n8nEngine.getExecution(id), seedRun.id),
    (value) => value.status === 'success',
    'Counter seed missing'
  )
  const second = await executeAndRead(
    { browser, page, input: input.peerEngine },
    await createAgentWorkflow(page, 'Namespace service B'),
    secondStatus.settings.engineNamespace
  )
  assert.equal(first.executionId, second.executionId)
  assert.equal(first.bridgeConnectionId, second.bridgeConnectionId)
  assert.equal(first.managedAgentId, second.managedAgentId)
  assert.notEqual(first.nativeTaskId, second.nativeTaskId)
  assert.notEqual(first.nativeTurnId, second.nativeTurnId)
  assert.notEqual(first.resultRefId, second.resultRefId)
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.providerTurnIds.length, 2)
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), hash)
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page.screenshot({ path: join(directory, 'second-engine-result.png') })
  return {
    status: 'passed',
    acceptanceBoundary: 'isolated original source UI/IPC + two pinned official n8n services',
    executions: [first, second],
    sameBridge: true,
    collidingExecutionIds: true,
    independentNativeReceipts: true,
    independentResultRefs: true,
    reconnectReadsOriginalNativeTask: true,
    staleConnectionScopeRejected: true,
    providerCalls: host.providerTurnIds.length,
    newAgents: 0,
    sourceProfileHashUnchanged: true,
    hidden: host.hidden,
    focused: host.focused,
    appBuildOrPackage: false
  }
}
