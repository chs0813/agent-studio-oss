import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  dismissAcceptanceOnboarding,
  closeAcceptanceDialogOverlay
} from './agent-studio-hidden-cdp-acceptance.mjs'

const root = process.cwd()
const require = createRequire(join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const executeFile = promisify(execFile)
const evidence =
  process.env.STUDIO_GROUP_ACCEPTANCE_OUTPUT ??
  join(tmpdir(), 'studio-group-organization-acceptance')
mkdirSync(evidence, { recursive: true })
const profile = mkdtempSync(join(tmpdir(), 'studio-group-profile-'))
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_E2E_HEADLESS: '1',
  ORCA_USER_DATA_PATH: profile,
  ORCA_DEV_USER_DATA_PATH: profile
}
delete env.ELECTRON_RUN_AS_NODE
const receipt = { profile, assertions: [], errors: [] }
let app
let page
async function launch() {
  app = await electron.launch({ args: [root, `--user-data-dir=${profile}`], env, timeout: 60000 })
  page = await app.firstWindow()
  page.on('pageerror', (error) => receipt.errors.push(error.message))
  const identity = await app.evaluate(({ app, BrowserWindow }) => ({
    root: app.getAppPath(),
    userData: app.getPath('userData'),
    visible: BrowserWindow.getAllWindows().some((window) => window.isVisible())
  }))
  assert.equal(identity.visible, false)
  assert.equal(realpathSync(identity.userData), realpathSync(profile))
  assert.equal(realpathSync(identity.root), realpathSync(root))
  receipt.identity = identity
  await page.waitForFunction(() => !!window.api?.managedAgents?.saveStructure)
  if (await page.locator('[data-onboarding-overlay]').count()) {
    await dismissAcceptanceOnboarding({
      page,
      fail: (message) => {
        throw new Error(message)
      }
    })
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const tip = page.getByRole('button', { name: 'Got it', exact: true })
    if (await tip.count()) {
      await tip.click()
    }
    await page.keyboard.press('Escape')
    await closeAcceptanceDialogOverlay(page)
    await page.waitForTimeout(300)
  }
  await page
    .getByRole('button', { name: /^(组织架构|Organization|Directory)$/ })
    .first()
    .click()
  await page.locator('[data-organization-view="graph"]').click()
  await page.locator('[data-structure-canvas]').waitFor()
}
async function newNode(kind, name) {
  await page
    .locator('[data-structure-canvas]')
    .getByRole('button', { name: /^(新建节点|New node)$/ })
    .click()
  const form = page.locator('[data-structure-editor]')
  await form.getByRole('combobox', { name: /^(新建节点|New node)$/ }).selectOption(kind)
  await form.getByLabel(/^(名称|Name)$/).fill(name)
  return form
}
async function save(form) {
  await form.getByRole('button', { name: /^(保存|Save)$/ }).click()
  await form.waitFor({ state: 'detached' })
}
async function snapshot() {
  return await page.evaluate(() => window.api.managedAgents.getDirectory())
}
async function organizationCli(args) {
  const result = await executeFile(
    process.execPath,
    [join(root, 'out/cli/index.js'), ...args, '--json'],
    {
      cwd: root,
      env,
      timeout: 20000
    }
  )
  return JSON.parse(result.stdout)
}
try {
  await launch()
  assert.equal((await snapshot()).profiles.length, 0)
  await save(await newNode('group', 'Studio Group'))
  await save(await newNode('department', 'Engineering'))
  receipt.assertions.push('empty group and department created using UI without native Agents')
  await page.evaluate(async () => {
    for (const system of ['claude', 'codex', 'grok', 'hermes', 'openclaw']) {
      await window.api.managedAgents.upsert({
        id: `gc1-fixture-${system}`,
        displayName: `Fixture ${system}`,
        system,
        workspaceId: `isolated-${system}`,
        workspacePath: null,
        createdAt: '2026-10-08T00:00:00Z',
        lastOpenedAt: null,
        tabId: null
      })
    }
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
  })
  await page.reload()
  await app.close()
  app = undefined
  await launch()
  const form = await newNode('role', 'Engineer')
  const before = await snapshot()
  const department = before.organizationUnits.find((unit) => unit.name === 'Engineering')
  await form.getByLabel(/^(所属部门|Department)$/).selectOption(department.id)
  await form.getByLabel('Fixture claude', { exact: true }).check()
  await form.getByLabel('Fixture codex', { exact: true }).check()
  await form.getByLabel(/^(主任职智能体|Primary Agent)$/).selectOption('gc1-fixture-claude')
  await save(form)
  const appointed = await snapshot()
  const role = appointed.roles.find((entry) => entry.name === 'Engineer')
  assert.equal(role.primaryAgentId, 'gc1-fixture-claude')
  assert.equal(
    appointed.profiles.filter((entry) =>
      entry.assignments.some((assignment) => assignment.roleIds.includes(role.id))
    ).length,
    2
  )
  const node = page.locator(`[data-structure-node="role:${role.id}"]`)
  await node.waitFor()
  assert.match(await node.innerText(), /Fixture claude/)
  await page.screenshot({ path: join(evidence, 'group-appointments.png'), animations: 'disabled' })
  receipt.assertions.push('role creation and multiple appointments shared with directory profiles')
  await page
    .locator('[data-structure-canvas]')
    .getByRole('button', { name: /^(撤销|Undo)$/ })
    .click()
  await page.waitForFunction(() =>
    window.api.managedAgents
      .getDirectory()
      .then((value) => !value.roles.some((entry) => entry.name === 'Engineer'))
  )
  const undone = await snapshot()
  assert.equal(
    undone.profiles.some((entry) =>
      entry.assignments.some((assignment) => assignment.roleIds.includes(role.id))
    ),
    false
  )
  await page
    .locator('[data-structure-canvas]')
    .getByRole('button', { name: /^(重做|Redo)$/ })
    .click()
  await page.waitForFunction(() =>
    window.api.managedAgents
      .getDirectory()
      .then((value) => value.roles.some((entry) => entry.name === 'Engineer'))
  )
  receipt.assertions.push('undo and redo restore the role and appointments through the same writer')
  await page
    .locator('[data-structure-canvas]')
    .getByRole('button', { name: /^(调整布局|Arrange layout)$/ })
    .click()
  await page.waitForFunction(() =>
    window.api.managedAgents.getDirectory().then((value) => value.structurePositions?.length > 0)
  )
  await page.locator('[data-organization-view="list"]').click()
  await page.getByText('Fixture claude', { exact: true }).first().click()
  const nameInput = page
    .locator('[data-organization-selected-agent="gc1-fixture-claude"] input')
    .first()
  await nameInput.fill('Renamed Claude')
  await page
    .locator('[data-organization-selected-agent="gc1-fixture-claude"]')
    .getByRole('button', { name: /^(保存名称|Save name)$/ })
    .click()
  await page.locator('[data-organization-view="graph"]').click()
  await page
    .locator(`[data-structure-node="role:${role.id}"]`)
    .getByText('Renamed Claude', { exact: true })
    .waitFor()
  receipt.assertions.push('directory rename reflected in graph without changing native identity')
  const persisted = await snapshot()
  await app.close()
  app = undefined
  await launch()
  const { access: _beforeAccess, ...durableBefore } = persisted
  const { access: _afterAccess, ...durableAfter } = await snapshot()
  assert.deepEqual(durableAfter, durableBefore)
  await page.screenshot({ path: join(evidence, 'group-restarted.png'), animations: 'disabled' })
  receipt.assertions.push('group, appointments and positions restored after source app restart')
  const text = await page.locator('[data-agent-directory]').innerText()
  assert.match(text, /通讯录|Directory/)
  assert.match(text, /组织图|Organization graph/)
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) => window.isVisible())
    ),
    false
  )
  receipt.assertions.push('second sidebar navigation and background window policy verified')
  const cli = await organizationCli(['studio', 'organization', 'show'])
  assert.equal(cli.ok, true)
  assert.equal(cli.organization.directoryRevision, durableAfter.revision)
  const roleResolution = await organizationCli(['studio', 'role', 'resolve', '--role-id', role.id])
  assert.equal(roleResolution.ok, true)
  assert.equal(roleResolution.agentId, 'gc1-fixture-claude')
  receipt.assertions.push(
    'real CLI reads the same organization owner and resolves the configured primary'
  )
  await app.close()
  app = await electron.launch({
    args: [
      root,
      '--serve',
      '--serve-port',
      '0',
      '--serve-no-pairing',
      `--user-data-dir=${profile}`
    ],
    env,
    timeout: 60000
  })
  // Wait for the host owner, without prompting the CLI to launch another desktop process.
  const deadline = Date.now() + 30000
  let headless
  while (Date.now() < deadline) {
    if (existsSync(join(profile, 'orca-runtime.json'))) {
      try {
        headless = await organizationCli(['studio', 'organization', 'show'])
        if (headless.ok) {
          break
        }
      } catch {
        /* Host IPC may still be starting. */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  assert.equal(headless?.ok, true)
  assert.deepEqual(headless.organization, cli.organization)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 0)
  receipt.assertions.push('headless serve restores the same organization with no desktop windows')
  receipt.status = 'passed'
} catch (error) {
  receipt.status = 'failed'
  receipt.failure = error.message
  if (page) {
    await Promise.resolve(page.screenshot({ path: join(evidence, 'failure.png') })).catch(() => {})
  }
  process.exitCode = 1
} finally {
  if (app) {
    await app.close().catch(() => {})
  }
  writeFileSync(join(evidence, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  console.log(
    JSON.stringify({
      status: receipt.status,
      assertions: receipt.assertions,
      failure: receipt.failure,
      evidence
    })
  )
}
