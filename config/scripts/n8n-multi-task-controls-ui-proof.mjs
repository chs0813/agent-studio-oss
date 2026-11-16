import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'
import { runOriginalEditor, openControls } from './n8n-execution-controls-ui-proof.mjs'

async function poll(read, accept, label) {
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(label)
}

/** Two original tasks reuse one stable test Agent; this is control acceptance, not review certification. */
export async function verifyN8nMultiTaskControlsUi({ browser, page, directory, input }) {
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile, 'Reuse the stable test Agent profile')
  const sourceHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.waitForFunction(() => Boolean(window.n8nEditorAcceptance), null, { timeout: 30000 })
  await connect(page, input)
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh Agents and bridge', exact: true }).click()
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((entry) => entry.id === 'installed-codex-ui-seed')
  assert(agent?.available)
  await page.getByLabel('Workflow name', { exact: true }).fill('Multi task control source')
  await page.getByLabel('Existing Agent', { exact: true }).click()
  await page
    .getByRole('option', { name: `${agent.displayName} · ${agent.system}`, exact: true })
    .click()
  await page
    .getByLabel('Agent task instructions', { exact: true })
    .fill(
      'Reply exactly STUDIO_N8N_MULTI_FIRST. Do not read or modify files, execute commands, or use the internet.'
    )
  await page.getByRole('button', { name: 'Create inactive Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Multi task control source', exact: true }).waitFor()
  const flow = await page.evaluate(async () => {
    const source = (await window.api.n8nEngine.listWorkflows({ name: 'Multi task control source' }))
      .data[0]
    const original = await window.api.n8nEngine.getWorkflow(source.id)
    const identity = structuredClone(
      original.nodes.find((node) => node.name === 'Native task identity')
    )
    const submit = structuredClone(
      original.nodes.find((node) => node.name === 'Submit native task')
    )
    if (!identity || !submit) {
      throw new Error('Original published task stages required')
    }
    identity.id = identity.name = 'Review identity'
    identity.position = [2100, 0]
    identity.parameters.assignments.assignments.find((field) => field.name === 'nodeId').value =
      'review-stage'
    submit.id = submit.name = 'Review submit'
    submit.position = [2300, 0]
    submit.parameters.jsonBody = submit.parameters.jsonBody
      .replaceAll("$('Native task identity')", "$('Review identity')")
      .replace(
        'Reply exactly STUDIO_N8N_MULTI_FIRST. Do not read or modify files, execute commands, or use the internet.',
        'This is an interruption acceptance task. Carefully reason through a detailed architecture review of a multi Agent workflow system. Write a comprehensive review. Do not read or edit files, use the internet, or execute commands. An interruption will be requested shortly.'
      )
    const edge = (node) => ({ node, type: 'main', index: 0 })
    return window.api.n8nEngine.createWorkflow({
      name: 'Original multi task cancellation acceptance',
      settings: original.settings,
      nodes: [
        ...original.nodes,
        identity,
        submit,
        {
          id: 'forced-error',
          name: 'Controlled n8n failure',
          type: 'n8n-nodes-base.stopAndError',
          typeVersion: 1,
          position: [2500, 0],
          parameters: { errorMessage: 'Acceptance: n8n fails after second native admission' }
        }
      ],
      connections: {
        ...original.connections,
        'Native result': { main: [[edge(identity.name)]] },
        [identity.name]: { main: [[edge(submit.name)]] },
        [submit.name]: { main: [[edge('Controlled n8n failure')]] }
      }
    })
  })
  const execution = (await runOriginalEditor({ browser, page, input }, flow.id)).data[0]
  const read = () =>
    page.evaluate((id) => window.api.n8nEngine.getExecutionControls(id), execution.id)
  const settled = (value) =>
    value.nativeTasks?.length === 2 &&
    value.nativeTasks.every(
      (entry) =>
        entry.task.state === 'known' &&
        ['completed', 'interrupted', 'cancelled', 'failed'].includes(entry.task.status)
    )
  try {
    const before = await poll(
      read,
      (value) =>
        value.execution.status === 'error' &&
        value.nativeTasks?.length === 2 &&
        value.nativeTasks[0].task.status === 'completed' &&
        ['submitted', 'working'].includes(value.nativeTasks[1].task.status),
      'Original two task execution did not expose a live second task after workflow failure'
    )
    writeFileSync(join(directory, 'multi-native-before.json'), JSON.stringify(before, null, 2))
    await openControls(page, execution.id)
    await page
      .getByText(`${agent.id} · review-stage: ${before.nativeTasks[1].task.status}`, {
        exact: true
      })
      .waitFor()
    assert(await page.getByRole('button', { name: 'Cancel execution', exact: true }).isEnabled())
    assert(
      !(await page
        .getByRole('button', { name: 'Retry original workflow', exact: true })
        .isEnabled())
    )
    await page.screenshot({ path: join(directory, 'multi-native-cancel-enabled.png') })
    await page.getByRole('button', { name: 'Cancel execution', exact: true }).click()
    const after = await poll(read, settled, 'Second original task terminal receipt missing')
    assert.equal(after.execution.status, 'error')
    assert.equal(after.nativeTasks[0].task.status, 'completed')
    assert(['interrupted', 'cancelled'].includes(after.nativeTasks[1].task.status))
    assert.deepEqual(
      after.nativeTasks.map((entry) => entry.task.id),
      before.nativeTasks.map((entry) => entry.task.id)
    )
    await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
    await page
      .getByText(`${agent.id} · review-stage: ${after.nativeTasks[1].task.status}`, { exact: true })
      .waitFor()
    assert(
      await page.getByRole('button', { name: 'Retry original workflow', exact: true }).isEnabled()
    )
    assert(!(await page.getByRole('button', { name: 'Cancel execution', exact: true }).isEnabled()))
    await page.screenshot({ path: join(directory, 'multi-native-cancel-receipt.png') })
    const host = await page.evaluate(() => window.n8nAcceptance.status())
    assert.equal(host.hidden, true)
    assert.equal(host.focused, false)
    assert.equal(host.providerTurnIds.length, 2)
    assert.equal(host.native.items.length, 2)
    assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), sourceHash)
    writeFileSync(join(directory, 'multi-native-after.json'), JSON.stringify(after, null, 2))
    return {
      status: 'passed',
      workflowId: flow.id,
      executionId: execution.id,
      nativeTasks: after.nativeTasks,
      providerTurnIds: host.providerTurnIds,
      hidden: true,
      focused: false,
      providerCalls: 2,
      newAgents: 0,
      distinctAgents: 1,
      reviewCertification: false,
      sourceProfileHashUnchanged: true,
      originalEditorManualRun: true,
      originalStoreAndAdapters: true,
      laterNativeCancelAfterN8nError: true,
      originalWorkflowErrorPreserved: true,
      retryOnlyAfterAllNativeTerminal: true,
      appBuildOrPackage: false
    }
  } finally {
    const current = await read()
    if (
      !settled(current) &&
      current.nativeTasks?.some(
        (entry) =>
          entry.task.state === 'known' &&
          ['queued', 'dispatching', 'submitted', 'working'].includes(entry.task.status)
      )
    ) {
      await page.evaluate((id) => window.api.n8nEngine.cancelExecution(id), execution.id)
      await poll(read, settled, 'Fixture cleanup requires original task terminal receipts')
    }
  }
}
