import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runOriginalEditor, openControls } from './n8n-execution-controls-ui-proof.mjs'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'

async function poll(read, accept, label) {
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(label)
}

/** Real original n8n error plus one original native turn; no fabricated queue states. */
export async function verifyErroredNativeCancellationUi({ browser, page, directory, input }) {
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile, 'Reuse the stable test Agent profile')
  const sourceHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.waitForFunction(() => Boolean(window.n8nEditorAcceptance), { timeout: 30000 })
  await connect(page, input)
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh Agents and bridge', exact: true }).click()
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((entry) => entry.id === 'installed-codex-ui-seed')
  assert(agent?.available)
  await page.getByLabel('Workflow name', { exact: true }).fill('Native error cancellation source')
  await page.getByLabel('Existing Agent', { exact: true }).click()
  await page
    .getByRole('option', { name: `${agent.displayName} · ${agent.system}`, exact: true })
    .click()
  await page
    .getByLabel('Agent task instructions', { exact: true })
    .fill(
      'This is an interruption acceptance task. Carefully review the current workspace and explain its architecture. Read only; do not edit files, use the internet, or execute commands. An interruption will be requested shortly.'
    )
  await page.getByRole('button', { name: 'Create inactive Agent workflow', exact: true }).click()
  await page
    .getByRole('button', { name: 'Native error cancellation source', exact: true })
    .waitFor()
  const flow = await page.evaluate(async () => {
    const source = (
      await window.api.n8nEngine.listWorkflows({ name: 'Native error cancellation source' })
    ).data[0]
    const original = await window.api.n8nEngine.getWorkflow(source.id)
    const edge = (node) => ({ node, type: 'main', index: 0 })
    return window.api.n8nEngine.createWorkflow({
      name: 'Errored flow with live native task',
      settings: original.settings,
      nodes: [
        ...original.nodes.filter((node) =>
          ['Start', 'Native task identity', 'Submit native task'].includes(node.name)
        ),
        {
          id: 'forced-error',
          name: 'Controlled n8n failure',
          type: 'n8n-nodes-base.stopAndError',
          typeVersion: 1,
          position: [500, 0],
          parameters: { errorMessage: 'Acceptance: n8n fails after native admission' }
        }
      ],
      connections: {
        Start: { main: [[edge('Native task identity')]] },
        'Native task identity': { main: [[edge('Submit native task')]] },
        'Submit native task': { main: [[edge('Controlled n8n failure')]] }
      }
    })
  })
  const execution = (await runOriginalEditor({ browser, page, input }, flow.id)).data[0]
  const read = () =>
    page.evaluate((id) => window.api.n8nEngine.getExecutionControls(id), execution.id)
  const terminal = (controls) =>
    controls.nativeTask.state === 'known' &&
    ['completed', 'interrupted', 'cancelled', 'failed'].includes(controls.nativeTask.status)
  try {
    const before = await poll(
      read,
      (value) =>
        value.execution.status === 'error' &&
        value.nativeTask.state === 'known' &&
        ['submitted', 'working'].includes(value.nativeTask.status),
      'Real n8n error and still-live native task were not observed together'
    )
    writeFileSync(join(directory, 'errored-native-before.json'), JSON.stringify(before, null, 2))
    await openControls(page, execution.id)
    await page.getByText('Workflow status: error', { exact: true }).waitFor()
    assert(await page.getByRole('button', { name: 'Cancel execution', exact: true }).isEnabled())
    assert(
      !(await page
        .getByRole('button', { name: 'Retry original workflow', exact: true })
        .isEnabled())
    )
    await page.screenshot({ path: join(directory, 'errored-native-cancel-enabled.png') })
    await page.getByRole('button', { name: 'Cancel execution', exact: true }).click()
    const after = await poll(read, terminal, 'Original native interruption receipt missing')
    assert(['interrupted', 'cancelled'].includes(after.nativeTask.status))
    assert.equal(after.nativeTask.id, before.nativeTask.id)
    assert.equal(after.execution.status, 'error')
    await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
    await page
      .getByText(`Native task status: ${after.nativeTask.status}`, { exact: true })
      .waitFor()
    assert(!(await page.getByRole('button', { name: 'Cancel execution', exact: true }).isEnabled()))
    assert(
      await page.getByRole('button', { name: 'Retry original workflow', exact: true }).isEnabled()
    )
    await page.screenshot({ path: join(directory, 'errored-native-cancel-receipt.png') })
    const host = await page.evaluate(() => window.n8nAcceptance.status())
    assert.equal(host.hidden, true)
    assert.equal(host.focused, false)
    assert.equal(host.providerTurnIds.length, 1)
    assert.equal(host.native.items.length, 1)
    assert.equal(host.native.items[0].id, before.nativeTask.id)
    assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), sourceHash)
    writeFileSync(join(directory, 'errored-native-after.json'), JSON.stringify(after, null, 2))
    return {
      status: 'passed',
      workflowId: flow.id,
      executionId: execution.id,
      nativeTaskId: before.nativeTask.id,
      nativeStatus: after.nativeTask.status,
      workflowStatus: after.execution.status,
      providerTurnId: host.providerTurnIds[0],
      hidden: true,
      focused: false,
      providerCalls: 1,
      newAgents: 0,
      sourceProfileHashUnchanged: true,
      originalEditorManualRun: true,
      originalStoreAndAdapters: true,
      nativeCancelAfterN8nError: true,
      originalWorkflowErrorPreserved: true,
      retryOnlyAfterNativeTerminal: true,
      appBuildOrPackage: false
    }
  } finally {
    // Reap only this admitted fixture task before the acceptance host is shut down.
    const current = await read()
    if (
      !terminal(current) &&
      current.nativeTask.state === 'known' &&
      current.nativeTask.status !== 'unknown'
    ) {
      await page.evaluate((id) => window.api.n8nEngine.cancelExecution(id), execution.id)
      await poll(read, terminal, 'Fixture cancellation cleanup needs a native terminal receipt')
    }
  }
}
