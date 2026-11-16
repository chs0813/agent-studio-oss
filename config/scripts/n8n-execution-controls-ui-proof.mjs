import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addN8nHumanApproval } from '../../src/main/workflow-n8n/n8n-native-task-workflow.ts'
import { fillHiddenGuestInput } from './n8n-editor-ui-proof.mjs'

async function poll(read, accept, label, timeout = 60000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(label)
}
export function approvalFixture(name) {
  const edge = (node) => ({ node, type: 'main', index: 0 })
  return addN8nHumanApproval({
    id: 'new-approval-fixture',
    name,
    active: false,
    settings: { executionOrder: 'v1', saveExecutionProgress: true },
    nodes: [
      {
        id: 'start',
        name: 'Start',
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        position: [0, 0],
        parameters: {}
      },
      {
        id: 'read',
        name: 'Read native output',
        type: 'n8n-nodes-base.set',
        typeVersion: 3.4,
        position: [240, 0],
        parameters: {
          assignments: {
            assignments: [
              {
                id: 'result',
                name: 'fixture',
                type: 'string',
                value: 'controlled-business-approval-frame'
              }
            ]
          },
          options: {}
        }
      },
      {
        id: 'done',
        name: 'Native result',
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        position: [1900, 0],
        parameters: {}
      }
    ],
    connections: {
      Start: { main: [[edge('Read native output')]] },
      'Read native output': { main: [[edge('Native result')]] }
    }
  })
}
export async function runOriginalEditor({ browser, page, input }, workflowId) {
  await page.waitForFunction(() => Boolean(window.n8nEditorAcceptance), null, { timeout: 30000 })
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page
    .locator(`[data-n8n-workflow-id="${workflowId}"]`)
    .getByRole('button', { name: 'Open editor', exact: true })
    .click()
  const guest = await poll(
    async () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find(
          (candidate) =>
            candidate !== page &&
            candidate.url().startsWith(input.baseUrl) &&
            candidate.url().includes(workflowId)
        ),
    (value) => Boolean(value),
    'Original n8n editor guest missing'
  )
  await guest
    .locator('[data-test-id="workflow-name-input"], input[type="password"]')
    .first()
    .waitFor()
  if (await guest.locator('input[type="password"]').count()) {
    await fillHiddenGuestInput(guest.getByLabel('Email', { exact: true }), input.ownerLogin.email)
    await fillHiddenGuestInput(
      guest.getByLabel('Password', { exact: true }),
      input.ownerLogin.password
    )
    await guest.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  await guest.locator('[data-test-id="execute-workflow-button"]').waitFor()
  await guest.locator('[data-test-id="execute-workflow-button"]').click()
  return poll(
    () =>
      page.evaluate(async (id) => {
        const [history, running] = await Promise.all([
          window.api.n8nEngine.listExecutions({ workflowId: id }),
          window.api.n8nEngine.listExecutions({ workflowId: id, status: 'running' })
        ])
        return { data: [...running.data, ...history.data] }
      }, workflowId),
    (list) => list.data.length > 0,
    'Manual execution missing'
  )
}
export async function openControls(page, id) {
  await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page
    .locator(`[data-n8n-execution-id="${id}"]`)
    .getByRole('button', { name: 'Execution controls', exact: true })
    .click()
}
export async function verifyN8nExecutionControlsUi({ browser, page, directory, input }) {
  const retryProof = process.env.ORCA_N8N_NATIVE_RETRY_UI_PROOF === '1'
  let businessRetry = null
  let legacyStop = null
  const context = { browser, page, input }
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  const sourceHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.waitForFunction(() => Boolean(window.api?.n8nEngine), null, { timeout: 30000 })
  writeFileSync(
    join(directory, 'initial-ui-state.json'),
    JSON.stringify(
      {
        url: page.url(),
        body: await page.locator('body').innerText(),
        status: await page.evaluate(() => window.api.n8nEngine.getStatus())
      },
      null,
      2
    ),
    { mode: 0o600 }
  )
  await page.getByLabel('Service URL', { exact: true }).fill(input.baseUrl)
  await page.getByLabel('n8n API key', { exact: true }).fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  const decisions = []
  for (const decision of ['approved', 'rejected']) {
    const draft = approvalFixture(`Business decision ${decision}`)
    const flow = await page.evaluate(
      (workflow) =>
        window.api.n8nEngine.createWorkflow({
          name: workflow.name,
          nodes: workflow.nodes,
          connections: workflow.connections,
          settings: workflow.settings
        }),
      draft
    )
    const list = await runOriginalEditor(context, flow.id)
    const id = list.data[0].id
    await poll(
      () => page.evaluate((id) => window.api.n8nEngine.getExecutionControls(id), id),
      (value) => value.businessApproval,
      'Original business wait unavailable'
    )
    await openControls(page, id)
    await page
      .getByRole('button', {
        name: decision === 'approved' ? 'Approve business result' : 'Reject business result',
        exact: true
      })
      .click()
    const terminal = await poll(
      () => page.evaluate((id) => window.api.n8nEngine.getExecution(id), id),
      (run) => ['success', 'error'].includes(run.status),
      'Decision terminal missing'
    )
    assert.equal(terminal.status, decision === 'approved' ? 'success' : 'error')
    writeFileSync(
      join(directory, `decision-${decision}-ui-state.json`),
      JSON.stringify(
        {
          view: await page.evaluate(() => window.n8nEditorAcceptance.state().view),
          controls: await page.getByRole('dialog').count(),
          refresh: await page
            .getByRole('button', { name: 'Refresh execution state', exact: true })
            .count(),
          text: (await page.locator('body').innerText())
            .replaceAll(input.apiKey, '[redacted]')
            .replaceAll(input.ownerLogin.password, '[redacted]')
            .slice(0, 2200)
        },
        null,
        2
      )
    )
    await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
    await page.getByText(`Workflow status: ${terminal.status}`, { exact: true }).waitFor()
    await page.screenshot({ path: join(directory, `business-${decision}.png`) })
    await assert.rejects(
      page.evaluate(({ id, decision }) => window.api.n8nEngine.decideExecution(id, decision), {
        id,
        decision
      }),
      /not_waiting/
    )
    decisions.push({
      id,
      decision,
      status: terminal.status,
      replayRefused: true,
      controlledResultFixture: true
    })
    if (retryProof && decision === 'rejected') {
      await page.getByRole('button', { name: 'Retry original workflow', exact: true }).click()
      const retried = await poll(
        async () =>
          (
            await page.evaluate(
              (workflowId) => window.api.n8nEngine.listExecutions({ workflowId, limit: 20 }),
              flow.id
            )
          ).data.find((row) => row.retryOf === id),
        Boolean,
        'Original public retry identity missing'
      )
      await poll(
        () => page.evaluate((id) => window.api.n8nEngine.getExecution(id), retried.id),
        (row) => row.status === 'error',
        'Retried controlled rejection not terminal'
      )
      await poll(
        () =>
          page.getByRole('button', { name: 'Refresh execution state', exact: true }).isEnabled(),
        Boolean,
        'Retry control read not settled'
      )
      await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
      await page
        .getByRole('heading', { name: `Execution controls #${retried.id}`, exact: true })
        .waitFor()
      await page.getByText('Workflow status: error', { exact: true }).waitFor()
      await page.screenshot({ path: join(directory, 'business-retry-current-execution.png') })
      await page
        .getByRole('button', { name: 'Review original execution result', exact: true })
        .click()
      await poll(
        async () =>
          browser
            .contexts()
            .flatMap((context) => context.pages())
            .some(
              (guest) =>
                guest !== page &&
                guest.url().startsWith(input.baseUrl) &&
                guest.url().includes(`/executions/${retried.id}`)
            ),
        Boolean,
        'Retried execution review route did not follow current identity'
      )
      businessRetry = {
        originalId: id,
        executionId: retried.id,
        status: 'error',
        currentRefreshAndReview: true,
        controlledResultFixture: true
      }
      await page.evaluate(() => window.n8nEditorAcceptance.returnToWorkflows())
    } else {
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    }
  }
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh Agents and bridge', exact: true }).click()
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((entry) => entry.id === 'installed-codex-ui-seed')
  assert(agent?.available)
  await page.getByLabel('Workflow name', { exact: true }).fill('Native cancellation acceptance')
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
  await page.getByRole('button', { name: 'Native cancellation acceptance', exact: true }).waitFor()
  const flow = (
    await page.evaluate(() =>
      window.api.n8nEngine.listWorkflows({ name: 'Native cancellation acceptance' })
    )
  ).data[0]
  const list = await runOriginalEditor(context, flow.id)
  const executionId = list.data[0].id
  const working = await poll(
    async () => {
      const current = await page.evaluate(
        (id) => window.api.n8nEngine.getExecutionControls(id),
        executionId
      )
      writeFileSync(join(directory, 'last-native-controls.json'), JSON.stringify(current, null, 2))
      return current
    },
    (value) =>
      value.nativeTask.state === 'known' &&
      ['submitted', 'working'].includes(value.nativeTask.status),
    'Existing native turn not observed'
  )
  await openControls(page, executionId)
  if (retryProof) {
    await assert.rejects(
      page.evaluate((id) => window.api.n8nEngine.retryExecution(id, false), executionId),
      /not_retryable/
    )
    legacyStop = await page.evaluate((id) => window.api.n8nEngine.stopExecution(id), executionId)
    assert.equal(legacyStop.id, executionId)
    assert(['running', 'waiting', 'canceled'].includes(legacyStop.status))
  } else {
    await page.getByRole('button', { name: 'Cancel execution', exact: true }).click()
  }
  const nativeTerminal = await poll(
    () => page.evaluate((id) => window.api.n8nEngine.getExecutionControls(id), executionId),
    (value) =>
      value.nativeTask.state === 'known' &&
      ['interrupted', 'cancelled'].includes(value.nativeTask.status),
    'Native cancellation receipt missing'
  )
  // The workflow may already stop itself on the original native interruption receipt.
  const result = await page.evaluate((id) => window.api.n8nEngine.cancelExecution(id), executionId)
  assert(['canceled', 'error'].includes(result.execution.status))
  assert.equal(nativeTerminal.nativeTask.id, working.nativeTask.id)
  await page.getByRole('button', { name: 'Refresh execution state', exact: true }).click()
  await page
    .getByText(`Native task status: ${nativeTerminal.nativeTask.status}`, { exact: true })
    .waitFor()
  await page.screenshot({ path: join(directory, 'native-cancellation.png') })
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  assert.equal(host.providerTurnIds.length, 1)
  assert.equal(host.native.items.length, 1)
  assert.equal(host.native.items[0].id, working.nativeTask.id)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), sourceHash)
  writeFileSync(join(directory, 'native-observation.json'), JSON.stringify(host.native, null, 2))
  return {
    status: 'passed',
    hidden: true,
    focused: false,
    decisions,
    businessRetry,
    legacyStop,
    nativeCancellation: {
      executionId,
      itemId: working.nativeTask.id,
      nativeStatus: nativeTerminal.nativeTask.status,
      workflowStatus: result.execution.status
    },
    originalEditorManualRun: true,
    originalStoreAndAdapters: true,
    managedAgentId: agent.id,
    providerCalls: 1,
    newAgentIdentities: 0,
    sourceProfileUnchanged: true,
    controlledWorkspaceFixture: true,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
