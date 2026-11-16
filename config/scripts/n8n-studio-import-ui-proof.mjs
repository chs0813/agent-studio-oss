import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { connect } from './n8n-engine-namespace-ui-proof.mjs'

/** Actual product source import, stable original Agent, original public API; no task execution. */
export async function verifyN8nStudioImportUi({ page, directory, input }) {
  const profile = process.env.ORCA_N8N_AGENT_WORKFLOW_PROFILE
  assert(profile, 'Reuse the established original Agent profile')
  const profileHash = createHash('sha256').update(readFileSync(profile)).digest('hex')
  await page.waitForFunction(() => Boolean(window.n8nEditorAcceptance), { timeout: 30000 })
  try {
    await connect(page, input)
  } catch (error) {
    const state = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('label')).map((element) => element.textContent),
      buttons: Array.from(document.querySelectorAll('button')).map((element) => element.textContent)
    }))
    writeFileSync(join(directory, 'studio-source-import-startup-state.json'), JSON.stringify(state))
    await page.screenshot({ path: join(directory, 'studio-source-import-startup.png') })
    throw error
  }
  const options = await page.evaluate(() => window.api.n8nEngine.getAgentWorkflowOptions())
  const agent = options.agents.find((value) => value.id === 'installed-codex-ui-seed')
  assert(agent?.available)
  let source = {
    schemaVersion: 2,
    workflowId: 'studio-product-source-import',
    version: 3,
    lifecycle: 'published',
    title: 'Product Studio source import acceptance',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: '2026-10-06T00:00:00.000Z',
    updatedAt: '2026-10-06T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Original Agent',
        config: {
          target: { mode: 'fixed_agent', agentId: agent.id },
          promptTemplate: 'Summarize the existing workspace. Do not edit files.',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' }
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'a',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'b',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
  const sourcePointer = process.env.N8N_STUDIO_SOURCE_RECEIPT
  let text = JSON.stringify(source)
  let publishedPlanHash
  let sourceReceipt
  if (sourcePointer) {
    const pointer = JSON.parse(readFileSync(sourcePointer, 'utf8'))
    sourceReceipt = pointer
    assert.equal(pointer.readOnly, true)
    text = readFileSync(pointer.sourceDefinition, 'utf8')
    assert.equal(createHash('sha256').update(text).digest('hex'), pointer.sourceDefinitionSha256)
    source = JSON.parse(text)
    assert.equal(source.workflowId, pointer.sourceWorkflowId)
    assert.equal(source.version, pointer.version)
    assert.equal(
      source.nodes.find((node) => node.type === 'agent_task')?.config.target.agentId,
      agent.id
    )
    publishedPlanHash = pointer.publishedPlanHash
  }
  const sourceHash = `sha256:${createHash('sha256').update(text).digest('hex')}`
  await page.getByRole('button', { name: 'Import workflow', exact: true }).click()
  await page.getByLabel('n8n or Studio workflow JSON', { exact: true }).setInputFiles({
    name: 'studio-source.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text)
  })
  await page.locator('[data-n8n-studio-import-preview]').waitFor()
  assert(
    (await page.locator('[data-n8n-studio-import-preview]').innerText()).includes(
      `${agent.displayName} · ${agent.system}`
    )
  )
  assert.equal(
    await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).isDisabled(),
    true
  )
  const before = await page.evaluate(
    (name) => window.api.n8nEngine.listWorkflows({ name }),
    source.title
  )
  assert.equal(before.data.length, 0, 'Read-only preview must not write a definition')
  await page.getByRole('button', { name: 'Enable bridge', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh import dependencies', exact: true }).click()
  await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).waitFor()
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('button')).some(
      (button) => button.textContent === 'Import as a new workflow' && !button.disabled
    )
  )
  const settle = async () => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  }
  await page.getByRole('dialog').evaluate((dialog) => {
    dialog.scrollTop = 0
  })
  await settle()
  await page.screenshot({ path: join(directory, 'studio-source-import-light.png') })
  await page.evaluate(() =>
    document.documentElement.classList.add('theme-transition-disabled', 'dark')
  )
  await settle()
  await page.screenshot({ path: join(directory, 'studio-source-import-dark.png') })
  await page.setViewportSize({ width: 420, height: 760 })
  await page.getByRole('dialog').evaluate((dialog) => {
    dialog.scrollTop = 0
  })
  await settle()
  await page.screenshot({ path: join(directory, 'studio-source-import-narrow.png') })
  await page
    .getByRole('button', { name: 'Import as a new workflow', exact: true })
    .scrollIntoViewIfNeeded()
  await settle()
  await page.screenshot({ path: join(directory, 'studio-source-import-narrow-actions.png') })
  await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).click()
  await page.getByRole('button', { name: source.title, exact: true }).waitFor()
  const imported = await page.evaluate(
    (name) => window.api.n8nEngine.listWorkflows({ name }),
    source.title
  )
  assert.equal(imported.data.length, 1)
  const flow = imported.data[0]
  assert.equal(flow.active, false)
  const definition = await page.evaluate((id) => window.api.n8nEngine.getWorkflow(id), flow.id)
  const provenance = JSON.parse(definition.nodes[0].notes)
  assert.equal(provenance.sourceHash, sourceHash)
  assert.equal(provenance.studioSource.workflowId, source.workflowId)
  assert.equal(provenance.studioSource.version, source.version)
  assert.match(provenance.studioSource.planHash, /^sha256:/)
  if (publishedPlanHash) {
    assert.equal(provenance.studioSource.planHash, publishedPlanHash)
  }
  const originalPrompt = source.nodes.find((node) => node.type === 'agent_task').config
    .promptTemplate
  assert(
    definition.nodes
      .find((node) => node.name === 'Submit native task')
      .parameters.jsonBody.includes(JSON.stringify(originalPrompt))
  )
  const settings = (await page.evaluate(() => window.api.n8nEngine.getStatus())).settings
  const assignments = definition.nodes.find((node) => node.name === 'Native task identity')
    .parameters.assignments.assignments
  assert(
    assignments.some(
      (item) => item.name === 'engineConnectionId' && item.value === settings.engineNamespace
    )
  )
  assert(assignments.some((item) => item.name === 'managedAgentId' && item.value === agent.id))
  const executions = await page.evaluate(
    (id) => window.api.n8nEngine.listExecutions({ workflowId: id }),
    flow.id
  )
  assert.equal(executions.data.length, 0)
  const credentialId = definition.nodes.find((node) => node.name === 'Submit native task')
    .credentials.httpHeaderAuth.id
  const n8nDatabase = new DatabaseSync(
    join(input.probeEnv.N8N_USER_FOLDER, '.n8n', 'database.sqlite'),
    { readOnly: true }
  )
  try {
    const credential = n8nDatabase
      .prepare('SELECT data FROM credentials_entity WHERE id=?')
      .get(credentialId)
    assert(
      credential && String(credential.data).startsWith('U2FsdGVkX1'),
      'Pinned original n8n stores salted ciphertext'
    )
    assert(
      !['Bearer', 'Authorization', '"value"'].some((field) =>
        String(credential.data).includes(field)
      )
    )
  } finally {
    n8nDatabase.close()
  }
  if (sourceReceipt) {
    assert.equal(
      createHash('sha256').update(readFileSync(sourceReceipt.sourceDefinition)).digest('hex'),
      sourceReceipt.sourceDefinitionSha256
    )
    const sourceDatabase = new DatabaseSync(sourceReceipt.sourceDatabase, { readOnly: true })
    try {
      const original = sourceDatabase
        .prepare(
          'SELECT definition_json FROM workflow_definition_versions WHERE workflow_id=? AND version=?'
        )
        .get(source.workflowId, source.version)
      assert(original)
      assert.equal(
        createHash('sha256').update(String(original.definition_json)).digest('hex'),
        sourceReceipt.sourceDefinitionSha256
      )
    } finally {
      sourceDatabase.close()
    }
  }
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  assert.equal(createHash('sha256').update(readFileSync(profile)).digest('hex'), profileHash)
  return {
    status: 'passed',
    realIpc: true,
    realPublicApi: true,
    previewBeforeCreate: true,
    bridgeDependencyGate: true,
    originalAgentId: agent.id,
    engineNamespace: settings.engineNamespace,
    importedWorkflowId: flow.id,
    sourceHash,
    sourcePlanHash: provenance.studioSource.planHash,
    sourceWorkflowId: source.workflowId,
    sourceVersion: source.version,
    publishedSourceReadOnly: !!sourcePointer,
    originalPromptUnchanged: true,
    n8nCredentialEncrypted: true,
    sourceDatabaseVersionUnchanged: !!sourceReceipt,
    importedInactive: true,
    importedExecutions: 0,
    providerCalls: 0,
    sourceProfileUnchanged: true,
    hidden: true,
    focused: false,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
