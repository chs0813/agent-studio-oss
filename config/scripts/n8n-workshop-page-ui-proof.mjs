import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'

/** Actual product task component → trusted IPC → original n8n → real native Agent → original Easel. */
export async function verifyWorkshopN8nPageUi({ page, directory, input }) {
  await page.waitForFunction(
    () =>
      typeof window.n8nAcceptance?.easelAgent === 'function' &&
      typeof window.n8nEditorAcceptance?.returnToWorkflows === 'function'
  )
  await connect(page, input)
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByLabel('Local port', { exact: true }).fill('0')
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Prepare workshop production', exact: true }).click()
  await page.getByRole('button', { name: 'Run through n8n', exact: true }).click()
  const panel = page.locator('[data-workshop-workflow]')
  const deadline = Date.now() + 600_000
  const observations = []
  while (Date.now() < deadline) {
    const status = await panel.locator('[role="status"]').allTextContents()
    observations.push({ at: Date.now(), status })
    writeFileSync(join(directory, 'workshop-status-probe.json'), JSON.stringify(observations))
    if (status.some((text) => /Execution status: (success|error|canceled|crashed)/.test(text))) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  assert((await panel.innerText()).includes('Execution status: success'), 'Actual n8n completed')
  const before = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((value) => value.startsWith('studio:workshop-n8n:'))
    return key ? JSON.parse(localStorage.getItem(key)) : null
  })
  assert(before, 'A scoped UI reference is saved')
  const verify = await page.evaluate(() => window.n8nAcceptance.verifyEasel())
  assert.match(await panel.innerText(), new RegExp(verify.artifactSha256))
  await page.screenshot({ path: join(directory, 'workshop-completed.png') })
  await page.reload()
  await page.getByRole('button', { name: 'Prepare workshop production', exact: true }).click()
  await page
    .locator('[data-workshop-workflow]')
    .getByText(/Execution status: success/)
    .waitFor({ timeout: 30_000 })
  assert(await page.getByRole('button', { name: 'Run through n8n', exact: true }).isDisabled())
  const after = await page.evaluate(
    async (scope) => {
      const launch = await window.api.n8nEngine.runs.get(scope)
      return { launch, observation: await window.n8nAcceptance.status() }
    },
    { connectionId: before.connectionId, workflowRunId: before.workflowRunId }
  )
  assert.equal(after.observation.easel.sends, 1)
  assert(after.launch?.executionId, 'Original accepted execution retained after reload')
  const outputs = await page.evaluate(
    (scope) => window.api.n8nEngine.executions.getOutputs(scope),
    {
      connectionId: before.connectionId,
      executionId: after.launch.executionId
    }
  )
  const hashes = outputs.outputs.flatMap((entry) =>
    entry.receipt.artifactRefs.map((ref) => ref.sha256)
  )
  assert(hashes.includes(verify.artifactSha256), 'Original n8n saved the actual video hash')
  return {
    status: 'pass',
    sourceComponent: 'WorkshopWorkflowTask',
    providerSends: 1,
    launch: after.launch,
    artifactHashes: hashes,
    liveBusinessEvidence: verify.evidence,
    uiReferenceReloadVerified: true,
    applicationRestartVerified: false
  }
}
