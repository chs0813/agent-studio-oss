import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Hidden Electron guests reject native keyboard focus. Drive the original Vue input handlers
// without showing/focusing the host or calling a separate workflow write API.
export async function fillHiddenGuestInput(input, value) {
  await input.evaluate((element, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, text)
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  assert.equal(await input.inputValue(), value)
}

async function readEditorStateUntil(read, accept, label) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    const value = await read()
    if (accept(value)) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(label)
}

/** Actual source browser, original guest/session policies and original n8n editor UI. */
export async function verifyN8nEditorUi({ browser, page, directory, input }) {
  await page.getByLabel('Service URL').fill(input.baseUrl)
  await page.getByLabel('n8n API key', { exact: true }).fill(input.apiKey)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByText('Configured', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Refresh workflows', exact: true }).click()
  await page.locator('[data-n8n-workflow-id]').first().waitFor()
  const source = {
    name: 'Original editor acceptance',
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
        name: 'Delivered',
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        position: [240, 0],
        parameters: {}
      }
    ],
    connections: { Start: { main: [[{ node: 'Delivered', type: 'main', index: 0 }]] } }
  }
  await page.getByRole('button', { name: 'Import workflow', exact: true }).click()
  await page.getByLabel('n8n or Studio workflow JSON', { exact: true }).setInputFiles({
    name: 'editor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(source))
  })
  await page.locator('[data-n8n-import-preview]').waitFor()
  await page.getByRole('button', { name: 'Import as a new workflow', exact: true }).click()
  await page.getByRole('button', { name: source.name, exact: true }).waitFor()
  const saved = (
    await page.evaluate((name) => window.api.n8nEngine.listWorkflows({ name }), source.name)
  ).data[0]
  assert(saved && !saved.active)
  await page
    .locator(`[data-n8n-workflow-id="${saved.id}"]`)
    .getByRole('button', { name: 'Open editor', exact: true })
    .click()
  await page.waitForFunction(() => window.n8nEditorAcceptance.state().view === 'terminal')
  const state = await page.evaluate(() => window.n8nEditorAcceptance.state())
  assert.equal(state.activeTabType, 'browser')
  assert.equal(state.browserTabs.length, 1)
  let guest
  const deadline = Date.now() + 60000
  while (Date.now() < deadline) {
    guest = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate !== page && candidate.url().startsWith(input.baseUrl))
    if (guest) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!guest) {
    const session = await browser.newBrowserCDPSession()
    const targets = await session.send('Target.getTargets')
    writeFileSync(
      join(directory, 'guest-targets.json'),
      JSON.stringify(
        targets.targetInfos.map(({ type, url }) => ({ type, url })),
        null,
        2
      )
    )
    throw new Error('Original browser guest did not become an inspectable n8n page')
  }
  await guest
    .locator('[data-test-id="workflow-name-input"], input[type="password"]')
    .first()
    .waitFor({ timeout: 30000 })
  if (await guest.locator('input[type="password"]').count()) {
    await fillHiddenGuestInput(guest.getByLabel('Email', { exact: true }), input.ownerLogin.email)
    await fillHiddenGuestInput(
      guest.getByLabel('Password', { exact: true }),
      input.ownerLogin.password
    )
    await guest.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  try {
    await guest.locator('[data-test-id="workflow-name-input"]').waitFor({ timeout: 30000 })
  } catch (error) {
    const bodyText = await guest.locator('body').innerText()
    const safeText = bodyText
      .replaceAll(input.apiKey, '[redacted]')
      .replaceAll(input.ownerLogin.password, '[redacted]')
    writeFileSync(
      join(directory, 'editor-failed-state.json'),
      JSON.stringify(
        {
          url: guest.url(),
          bodyText: safeText.slice(0, 2000),
          headerCount: await guest.locator('[data-test-id="workflow-name-input"]').count()
        },
        null,
        2
      )
    )
    await guest.screenshot({ path: join(directory, 'editor-failed-state.png') })
    throw error
  }
  const registration = await page.evaluate(async () => {
    const webview = document.querySelector('webview')
    const state = window.n8nEditorAcceptance.state()
    return (
      webview &&
      (await window.api.browser.isGuestRegistered({
        browserPageId: state.browserTabs[0].activePageId,
        webContentsId: webview.getWebContentsId()
      }))
    )
  })
  assert.equal(registration, true, 'Original manager must register the real browser guest')
  const editedName = 'Saved through original n8n editor'
  await guest.locator('[data-test-id="workflow-name-input"]').click()
  const nameInput = guest.locator(
    '[data-test-id="workflow-name-input"] input, input[data-test-id="workflow-name-input"]'
  )
  await fillHiddenGuestInput(nameInput, editedName)
  await nameInput.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
    )
  )
  const save = guest.locator('[data-test-id="workflow-save-button"]')
  const explicitSave = (await save.count()) > 0 && (await save.isEnabled())
  if (explicitSave) {
    await save.click()
  }
  const renamed = await readEditorStateUntil(
    () => page.evaluate((id) => window.api.n8nEngine.getWorkflow(id), saved.id),
    (workflow) => workflow.name === editedName,
    'Original editor rename was not persisted'
  )
  assert.equal(renamed.name, editedName)
  await guest.locator('[data-test-id="execute-workflow-button"]').click()
  const runs = await readEditorStateUntil(
    () => page.evaluate((id) => window.api.n8nEngine.listExecutions({ workflowId: id }), saved.id),
    (list) => list.data.some((run) => run.status === 'success'),
    'Original editor manual execution did not succeed'
  )
  const completed = runs.data.find((run) => run.status === 'success')
  assert(completed)
  const detail = await page.evaluate((id) => window.api.n8nEngine.getExecution(id), completed.id)
  assert.equal(detail.status, 'success')
  assert.equal(detail.workflowId, saved.id)
  assert.equal(detail.mode, 'manual')
  await page.screenshot({ path: join(directory, 'original-editor-host.png') })
  await guest.screenshot({ path: join(directory, 'original-editor-guest.png') })
  const host = await page.evaluate(() => window.n8nAcceptance.status())
  assert.equal(host.hidden, true)
  assert.equal(host.focused, false)
  await page.evaluate(() => window.api.n8nEngine.disconnect())
  return {
    status: 'passed',
    hidden: host.hidden,
    focused: host.focused,
    originalBrowserStore: true,
    originalGuestRegistered: registration,
    originalEditorUi: true,
    editedViaUi: true,
    saveMethod: explicitSave ? 'original save button' : 'original autosave',
    hiddenGuestInputEvents: true,
    cdpWebviewMetadataAdaptedForPlaywright: true,
    manualRunViaUi: true,
    workflowId: saved.id,
    executionId: completed.id,
    executionStatus: completed.status,
    executionMode: detail.mode,
    providerCalls: 0,
    controlledWorkspaceFixture: true,
    appBuildOrPackage: false,
    installedAppUpdated: false
  }
}
