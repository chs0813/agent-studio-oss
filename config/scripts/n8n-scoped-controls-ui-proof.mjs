import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'
import {
  approvalFixture,
  openControls,
  runOriginalEditor
} from './n8n-execution-controls-ui-proof.mjs'

async function poll(read, accept, label) {
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(label)
}
async function createAndRun(context, name) {
  const draft = approvalFixture(name)
  const flow = await context.page.evaluate(
    (draft) =>
      window.api.n8nEngine.createWorkflow({
        name: draft.name,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      }),
    draft
  )
  const result = await runOriginalEditor(context, flow.id)
  return { workflowId: flow.id, executionId: result.data[0].id }
}
export async function verifyN8nScopedControlsUi({ browser, page, directory, input }) {
  assert(input.peerEngine, 'Owned second engine required')
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  const hash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.waitForFunction(
    () => Boolean(window.api?.n8nEngine?.executions && window.n8nEditorAcceptance),
    null,
    { timeout: 30000 }
  )
  // Engine A already owns the parent's public stop execution1. Consume B1 through
  // its original business gate, so the two real waiting executions both have ID2.
  const second = await connect(page, input.peerEngine)
  const secondScope = (executionId) => ({ connectionId: second.settings.connectionId, executionId })
  const seed = await createAndRun({ browser, page, input: input.peerEngine }, 'Scoped counter seed')
  await poll(
    () =>
      page.evaluate(
        (scope) => window.api.n8nEngine.executions.getControls(scope),
        secondScope(seed.executionId)
      ),
    (row) => row.businessApproval,
    'Second seed wait missing'
  )
  await page.evaluate(async (scope) => {
    const controls = await window.api.n8nEngine.executions.getControls(scope)
    return window.api.n8nEngine.executions.decide({
      ...scope,
      decision: 'approved',
      approvalRef: controls.businessApprovalRef
    })
  }, secondScope(seed.executionId))
  await poll(
    () => page.evaluate((id) => window.api.n8nEngine.getExecution(id), seed.executionId),
    (row) => row.status === 'success',
    'Seed decision did not finish'
  )
  const secondRun = await createAndRun(
    { browser, page, input: input.peerEngine },
    'Second service scope'
  )
  await poll(
    () =>
      page.evaluate(
        (scope) => window.api.n8nEngine.executions.getControls(scope),
        secondScope(secondRun.executionId)
      ),
    (row) => row.businessApproval,
    'Second service business wait missing'
  )
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  const first = await connect(page, input)
  const firstRun = await createAndRun({ browser, page, input }, 'First service scope')
  assert.equal(firstRun.executionId, secondRun.executionId)
  const captured = { connectionId: first.settings.connectionId, executionId: firstRun.executionId }
  await poll(
    () => page.evaluate((scope) => window.api.n8nEngine.executions.getControls(scope), captured),
    (row) => row.businessApproval,
    'First service business wait missing'
  )
  await openControls(page, firstRun.executionId)
  await page.getByRole('button', { name: 'Approve business result', exact: true }).waitFor()
  const current = await page.evaluate(async (peer) => {
    await window.api.n8nEngine.disconnect()
    return window.api.n8nEngine.connect({ baseUrl: peer.baseUrl, apiKey: peer.apiKey })
  }, input.peerEngine)
  assert.notEqual(current.settings.connectionId, captured.connectionId)
  const refused = []
  for (const method of ['getControls', 'decide', 'cancel', 'retry']) {
    await assert.rejects(
      page.evaluate(
        ({ method, scope }) =>
          window.api.n8nEngine.executions[method]({
            ...scope,
            ...(method === 'decide' ? { decision: 'approved' } : {})
          }),
        { method, scope: captured }
      ),
      /n8n_execution_connection_changed/
    )
    refused.push(method)
  }
  // This is the actual source button and its captured adapter, not only a direct API check.
  await page.getByRole('button', { name: 'Approve business result', exact: true }).click()
  await page.getByRole('alert').waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Approve business result', exact: true }).count(),
    0
  )
  await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
  await page.getByRole('alert').waitFor()
  await page.screenshot({ path: join(directory, 'captured-engine-refused.png') })
  const secondStill = await page.evaluate(
    (scope) => window.api.n8nEngine.executions.getControls(scope),
    { connectionId: current.settings.connectionId, executionId: secondRun.executionId }
  )
  assert.equal(secondStill.execution.status, 'waiting')
  assert.equal(secondStill.businessApproval, true)
  await page.getByRole('button', { name: 'Review original execution result', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('alert').waitFor()
  await page.screenshot({ path: join(directory, 'captured-review-refused.png') })
  // Own both controlled waits to terminal through their correct current scopes.
  await page.evaluate((scope) => window.api.n8nEngine.executions.cancel(scope), {
    connectionId: current.settings.connectionId,
    executionId: secondRun.executionId
  })
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  const reconnected = await connect(page, input)
  const firstStill = await page.evaluate(
    (scope) => window.api.n8nEngine.executions.getControls(scope),
    { connectionId: reconnected.settings.connectionId, executionId: firstRun.executionId }
  )
  assert.equal(firstStill.execution.status, 'waiting')
  assert.equal(firstStill.businessApproval, true)
  await page.evaluate((scope) => window.api.n8nEngine.executions.cancel(scope), {
    connectionId: reconnected.settings.connectionId,
    executionId: firstRun.executionId
  })
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  assert.equal(host.providerTurnIds.length, 0)
  assert.equal(host.native.items.length, 0)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), hash)
  const receipt = {
    status: 'passed',
    captured,
    secondConnectionId: current.settings.connectionId,
    firstRun,
    secondRun,
    refused,
    actualApproveAndRefreshRefused: true,
    changedServiceReviewRefused: true,
    bothOriginalWaitsRetained: true,
    ownedWaitsCancelled: true,
    hidden: true,
    focused: false,
    providerCalls: 0,
    newAgentIdentities: 0,
    sourceProfileUnchanged: true,
    controlledBusinessFixtures: true,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
  writeFileSync(join(directory, 'scoped-controls-proof.json'), JSON.stringify(receipt, null, 2))
  return receipt
}
