import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeResourcePhase } from './n8n-owned-process-metrics.mjs'

/** Original product template + production trigger service + original n8n and registered Agent. */
export async function verifyN8nAutomationUi({ page, directory, input }) {
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile, 'Stable existing Agent profile required')
  const profileHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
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
  assert(agent?.available, 'Existing original Agent must be ready')
  if (process.env.ORCA_N8N_RESOURCE_PROOF === '1') {
    writeResourcePhase('source-idle')
    await new Promise((resolve) => setTimeout(resolve, 15_000))
    writeResourcePhase('source-configuring')
  }
  const title = 'Original n8n scheduled Agent acceptance'
  await page.getByLabel('Workflow name', { exact: true }).fill(title)
  await page.getByRole('combobox', { name: 'Existing Agent', exact: true }).click()
  await page
    .getByRole('option', { name: `${agent.displayName} · ${agent.system}`, exact: true })
    .click()
  await page
    .getByLabel('Agent task instructions', { exact: true })
    .fill('Reply exactly STUDIO_N8N_AUTOMATION_VERIFIED. Do not edit files or use tools.')
  await page.getByRole('combobox', { name: 'Workflow trigger', exact: true }).click()
  await page.getByRole('option', { name: 'Automation (publish in n8n first)', exact: true }).click()
  await page.screenshot({ path: join(directory, 'automation-agent-template.png') })
  await page.getByRole('button', { name: 'Create inactive Agent workflow', exact: true }).click()
  await page.getByRole('button', { name: title, exact: true }).waitFor()
  const workflow = await page.evaluate(async (name) => {
    const page = await window.api.n8nEngine.listWorkflows({ name })
    return window.api.n8nEngine.getWorkflow(page.data[0].id)
  }, title)
  assert.equal(workflow.active, false)
  const publish = await fetch(`${input.baseUrl}/api/v1/workflows/${workflow.id}/publish`, {
    method: 'POST',
    headers: { 'X-N8N-API-KEY': input.apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({ versionId: workflow.versionId })
  })
  assert(publish.ok, `Original n8n publication HTTP ${publish.status}`)
  // Original publishing returns before live webhook registration; wait before this one real submission.
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const automation = await page.evaluate(
    (id) => window.n8nAcceptance.createAutomation(id),
    workflow.id
  )
  assert.equal(automation.workflowRef.version, workflow.versionId)
  writeResourcePhase('source-native-workflow')
  const run = await page.evaluate((id) => window.n8nAcceptance.runAutomation(id), automation.id)
  assert.equal(run.status, 'dispatching')
  assert.equal(run.error, 'n8n_automation_delivery_unverifiable')
  assert.equal(run.n8nExecution.executionId, null)
  const restart = await page.evaluate(() => window.n8nAcceptance.restartAutomationTrigger())
  assert.equal(restart.deliveryCount, 1)
  assert.equal(restart.rendererAttached, false)
  const deadline = Date.now() + 180_000
  let completed = false
  while (Date.now() < deadline) {
    const current = await page.evaluate(
      (id) => window.n8nAcceptance.listAutomationRuns(id),
      automation.id
    )
    const target = current.find((row) => row.id === run.id)
    if (target?.status === 'completed') {
      completed = true
      break
    }
    if (target?.status === 'dispatch_failed') {
      throw new Error(`Original automation failed: ${target.error}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert(completed, 'Original automation terminal receipt required within the acceptance deadline')
  if (process.env.ORCA_N8N_RESOURCE_PROOF === '1') {
    writeResourcePhase('source-post-task-idle')
    await new Promise((resolve) => setTimeout(resolve, 15_000))
    writeResourcePhase('source-control-verification')
  }
  const runs = await page.evaluate(
    (id) => window.n8nAcceptance.listAutomationRuns(id),
    automation.id
  )
  const terminal = runs.find((row) => row.id === run.id)
  assert.equal(terminal.status, 'completed')
  assert(terminal.n8nExecution.executionId)
  assert.equal(terminal.workflowRunId, null, 'No synthesized legacy WorkflowRunRecord')
  const controls = await page.evaluate(
    (id) => window.api.n8nEngine.getExecutionControls(id),
    terminal.n8nExecution.executionId
  )
  assert.equal(controls.execution.status, 'success')
  assert.equal(controls.execution.workflowVersionId, workflow.versionId)
  assert.equal(controls.nativeTask.state, 'known')
  assert.equal(controls.nativeTask.status, 'completed')
  await page.evaluate((input) => window.n8nAcceptance.armPublicationRace(input), {
    workflowId: workflow.id,
    apiKey: input.apiKey
  })
  const rejectedRun = await page.evaluate(
    (id) => window.n8nAcceptance.runAutomation(id),
    automation.id
  )
  writeFileSync(
    join(directory, 'automation-proof-phase.json'),
    JSON.stringify({ phase: 'publication_race_dispatched', at: Date.now(), runId: rejectedRun.id })
  )
  const refusalDeadline = Date.now() + 60_000
  let refused = null
  while (Date.now() < refusalDeadline) {
    const latest = await page.evaluate(
      (id) => window.n8nAcceptance.listAutomationRuns(id),
      automation.id
    )
    const candidate = latest.find((row) => row.id === rejectedRun.id)
    writeFileSync(
      join(directory, 'automation-proof-phase.json'),
      JSON.stringify({
        phase: 'publication_race_reconcile',
        at: Date.now(),
        status: candidate?.status
      })
    )
    if (candidate?.status === 'dispatch_failed') {
      refused = candidate
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert(
    refused,
    'Changed publication must reject and release the trigger lease from original refusal evidence'
  )
  const rejectedControls = await page.evaluate(
    (id) => window.api.n8nEngine.getExecutionControls(id),
    refused.n8nExecution.executionId
  )
  assert.equal(rejectedControls.execution.status, 'error')
  assert.equal(rejectedControls.nativeTask.state, 'none')
  assert.notEqual(rejectedControls.execution.workflowVersionId, workflow.versionId)
  const observation = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(observation.automation.deliveryCount, 2)
  assert.equal(observation.providerTurnIds.length, 1)
  assert.equal(observation.hidden, true)
  assert.equal(observation.focused, false)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), profileHash)
  const executions = await page.evaluate(
    (id) => window.api.n8nEngine.listExecutions({ workflowId: id, limit: 100 }),
    workflow.id
  )
  assert.equal(executions.data.length, 2)
  const receipt = {
    sourceComponentAcceptance: true,
    wholeAppBuild: false,
    n8nVersion: '2.41.7',
    workflowId: workflow.id,
    versionId: workflow.versionId,
    automationId: automation.id,
    runId: run.id,
    executionId: terminal.n8nExecution.executionId,
    managedAgentId: agent.id,
    lostAcknowledgement: true,
    triggerServiceRestart: true,
    wholeAppRestart: false,
    reconciliationWithoutReplay: true,
    originalNativeTaskCompleted: true,
    publicationRaceRejectedBeforeAdmission: true,
    rejectedExecutionId: refused.n8nExecution.executionId,
    terminalStatus: terminal.status,
    providerCalls: observation.providerTurnIds.length,
    deliveries: observation.automation.deliveryCount,
    hidden: observation.hidden,
    focused: observation.focused,
    sourceProfilePreserved: true,
    originalModel: observation.native.model,
    originalModelProvider: observation.native.modelProvider,
    originalSandbox: observation.native.sandbox
  }
  writeFileSync(join(directory, 'automation-receipt.json'), JSON.stringify(receipt, null, 2), {
    mode: 0o600
  })
  return receipt
}
