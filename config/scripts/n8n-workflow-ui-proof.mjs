import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Source component, original typed IPC and actual disposable n8n API; no provider turn. */
export async function verifyN8nWorkflowUi({ page, directory, input }) {
  await page.getByLabel('Service URL').fill(input.baseUrl)
  await page.getByLabel('n8n API key', { exact: true }).fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('n8n API key', { exact: true }).inputValue(), '')
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page.locator('[data-n8n-workflow-id]').first().waitFor()
  const source = {
    name: 'Source UI imported workflow',
    id: 'old-source-definition',
    active: true,
    nodes: [
      {
        name: 'Start',
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        position: [0, 0],
        parameters: {}
      }
    ],
    connections: {},
    settings: {},
    staticData: { sourceExecution: 'old-run' },
    pinData: { Start: [{ json: { executionId: 'old-run' } }] }
  }
  await page.getByRole('button', { name: 'Import workflow', exact: true }).click()
  assert.equal(
    await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).isDisabled(),
    true
  )
  await page.getByLabel('n8n or Studio workflow JSON', { exact: true }).setInputFiles({
    name: 'source.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(source))
  })
  await page.locator('[data-n8n-import-preview]').waitFor()
  assert(
    (await page.locator('[data-n8n-import-preview]').innerText()).includes(
      'id, active, staticData, pinData'
    )
  )
  assert.equal(
    (
      await page.evaluate(() =>
        window.api.n8nEngine.listWorkflows({ name: 'Source UI imported workflow' })
      )
    ).data.length,
    0
  )
  await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).click()
  await page.getByRole('button', { name: 'Source UI imported workflow', exact: true }).waitFor()
  const imported = await page.evaluate(() =>
    window.api.n8nEngine.listWorkflows({ name: 'Source UI imported workflow' })
  )
  assert.equal(imported.data.length, 1)
  const workflow = imported.data[0]
  assert.notEqual(workflow.id, source.id)
  assert.equal(workflow.active, false)
  const persisted = await page.evaluate((id) => window.api.n8nEngine.getWorkflow(id), workflow.id)
  assert.deepEqual(
    persisted.nodes.map(({ name, type, typeVersion, position, parameters }) => ({
      name,
      type,
      typeVersion,
      position,
      parameters
    })),
    source.nodes
  )
  assert.deepEqual(persisted.connections, source.connections)
  assert.equal(persisted.staticData == null || Object.keys(persisted.staticData).length === 0, true)
  assert.equal(!persisted.pinData || Object.keys(persisted.pinData).length === 0, true)
  const runs = await page.evaluate(
    (id) => window.api.n8nEngine.listExecutions({ workflowId: id }),
    workflow.id
  )
  assert.equal(runs.data.length, 0)
  await page.getByLabel('Search workflows', { exact: true }).fill('Source UI imported workflow')
  await page.getByRole('button', { name: 'Search workflows', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-n8n-workflow-id]').length === 1)
  await page.screenshot({ path: join(directory, 'workflow-light.png') })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: join(directory, 'workflow-dark.png') })
  await page.setViewportSize({ width: 420, height: 760 })
  await page.screenshot({ path: join(directory, 'workflow-narrow.png') })
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  return {
    status: 'passed',
    hidden: host.hidden,
    focused: host.focused,
    realIpc: true,
    realPublicApi: true,
    controlledSettingsFixture: true,
    importedWorkflowId: workflow.id,
    sourceIdentityNotReused: true,
    previewBeforeCreate: true,
    importedInactive: true,
    sourceExecutionDataNotReplayed: true,
    importedExecutions: runs.data.length,
    sourceSearchVerified: true,
    originalEditorNavigation: 'unit-covered-only',
    providerCalls: 0,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
