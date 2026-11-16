import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createEaselN8nPageConsumer } from './easel-n8n-page-consumer.mjs'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'

/** Exercises the existing page API and source component, not a separate Easel product UI. */
export async function verifyEaselN8nPageUi({ page, directory, input }) {
  await page.waitForFunction(
    () =>
      typeof window.n8nEditorAcceptance?.returnToWorkflows === 'function' &&
      typeof window.n8nAcceptance?.easelSource === 'function'
  )
  await connect(page, input)
  await page.getByRole('button', { name: 'Create Agent workflow', exact: true }).click()
  await page.getByLabel('Local port', { exact: true }).fill('0')
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.keyboard.press('Escape')
  const source = await page.evaluate(() => window.n8nAcceptance.easelSource())
  const launch = await createEaselN8nPageConsumer(page, source)
  const deadline = Date.now() + 600_000
  let result
  do {
    result = await launch.consumer.read()
    if (result.state === 'failed') {
      throw new Error('easel_page_execution_failed')
    }
    if (result.state === 'succeeded') {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 750))
  } while (Date.now() < deadline)
  assert.equal(result.state, 'succeeded', 'Original scenario reaches a verifiable terminal result')
  const verified = await page.evaluate(() => window.n8nAcceptance.verifyEasel())
  const recovered = await createEaselN8nPageConsumer(page, source)
  assert.equal(recovered.recoveredExistingLaunch, true)
  assert.equal((await recovered.consumer.read()).state, 'succeeded')
  const status = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(status.hidden, true)
  assert.equal(status.focused, false)
  assert.equal(status.easel.sends, 1, 'Saved page launch never replays the native provider')
  await page.screenshot({ path: join(directory, 'easel-page-source-workspace.png') })
  return {
    scenario: process.env.ORCA_N8N_LIVE_EASEL_SCENARIO,
    workflowRunId: launch.workflowRunId,
    state: result.state,
    artifactSha256: verified.artifactSha256,
    additionalArtifactSha256: verified.additionalArtifactSha256 ?? [],
    recoveredExistingLaunch: true,
    providerSends: status.easel.sends,
    liveProvider: status.easel.live,
    hidden: status.hidden,
    focused: status.focused,
    scope: 'existing page IPC consumer and source N8nWorkflowWorkspace; not full Easel product UI'
  }
}
