import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { _electron as electron } from '@stablyai/playwright-test'
import { clickAgentChatsNavigation } from './agent-studio-hidden-cdp-acceptance.mjs'

const profile = mkdtempSync(join(tmpdir(), 'studio-workbuddy-native-ui-'))
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT ?? '9476')
const proofPath = process.env.ORCA_ACCEPTANCE_RECEIPT ?? join(profile, 'receipt.json')
let app
let page
let stage = 'launch'
function nativeWorkers() {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      return match ? [{ pid: Number(match[1]), owner: Number(match[2]), command: match[3] }] : []
    })
  return {
    all: new Set(rows.map((row) => row.pid)),
    owned: rows
      .filter(
        (row) => row.owner === app.process().pid && row.command.includes('/cli/bin/codebuddy')
      )
      .map((row) => row.pid)
  }
}
try {
  app = await electron.launch({
    args: [
      resolve('out/main/index.js'),
      `--user-data-dir=${join(profile, 'user-data')}`,
      `--remote-debugging-port=${port}`
    ],
    env: {
      ...process.env,
      ORCA_DEV_USER_DATA_PATH: join(profile, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    }
  })
  page = await app.firstWindow()
  assert.ok(page, 'Hidden renderer not available')
  stage = 'directory'
  await page.waitForFunction(() => Boolean(window.api?.sessionRuntime && window.api?.nativeChat))
  const original = await page.evaluate(async () => {
    const directory = await window.api.sessionRuntime.list('workbuddy', { limit: 100 })
    const row = directory.sessions?.[0]
    if (!directory.ok || !row) {
      throw new Error('Original WorkBuddy directory unavailable')
    }
    const binding = {
      agent: 'workbuddy',
      sessionId: row.session_id,
      cwd: row.cwd
    }
    const controls = await window.api.nativeChat.getControls(binding)
    const model = controls?.options.find((option) => option.id === 'model')
    return {
      binding,
      nativeIds: directory.sessions.map((entry) => entry.session_id).sort(),
      managedIds: (await window.api.managedAgents.list()).map((entry) => entry.id).sort(),
      modelCount: model?.kind.type === 'select' ? model.kind.choices.length : 0
    }
  })
  await clickAgentChatsNavigation({
    page,
    fail: (message) => {
      throw new Error(message)
    },
    labels: ['Agent chats', '智能体会话', '会话']
  })
  await page.locator('[data-agent-session-system="workbuddy"]').click()
  const instance = page.locator('[data-agent-instance]:not([disabled])').first()
  await instance.waitFor({ state: 'visible', timeout: 30000 })
  stage = 'open-original-thread'
  await instance.click()
  const composer = page.locator('[data-composer-scope-key]').last()
  await composer.waitFor({ state: 'visible', timeout: 30000 })
  stage = 'model-picker'
  const model = page.getByRole('button', { name: /^(Model|模型)\s/ }).last()
  await model.waitFor({ state: 'visible', timeout: 30000 })
  stage = 'native-controls'
  const previousWorkers = nativeWorkers().owned
  assert.equal(previousWorkers.length, 1, 'Expected one SDK worker owned by the isolated Studio')
  await model.click()
  await page.getByRole('menu').last().waitFor({ state: 'visible' })
  stage = 'idle-model-directory-refresh'
  const deadline = Date.now() + 30000
  let replaced = false
  while (Date.now() < deadline) {
    const workers = nativeWorkers()
    if (workers.owned.length === 1 && previousWorkers.every((pid) => !workers.all.has(pid))) {
      replaced = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(replaced, 'Model menu did not replace and close its original idle SDK worker')
  const refreshedModelCount = await page.evaluate(async (binding) => {
    const snapshot = await window.api.nativeChat.getControls(binding)
    const model = snapshot?.options.find((option) => option.id === 'model')
    return model?.kind.type === 'select' ? model.kind.choices.length : 0
  }, original.binding)
  await page.waitForFunction(
    (count) => document.querySelectorAll('[role="menuitemradio"]').length === count,
    refreshedModelCount
  )
  const modelChoiceCount = await page.getByRole('menu').last().getByRole('menuitemradio').count()
  assert.ok(original.modelCount > 0, 'Original model directory unavailable')
  assert.equal(
    modelChoiceCount,
    refreshedModelCount,
    'UI model directory differs from the native directory'
  )
  await page.keyboard.press('Escape')
  const permission = page.getByRole('button', { name: /Permission|权限/ }).last()
  const thought = page.getByRole('button', { name: /Reasoning|Thinking|Thought|思考|推理/i }).last()
  await permission.waitFor({ state: 'visible', timeout: 15000 })
  await thought.waitFor({ state: 'visible', timeout: 15000 })
  const permissionVisible = await permission.isVisible()
  const thoughtVisible = await thought.isVisible()
  assert.ok(await permission.isEnabled(), 'Original permission picker is disabled')
  assert.ok(await thought.isEnabled(), 'Original thought picker is disabled')
  const composerBounds = await composer.boundingBox()
  assert.ok(composerBounds, 'Composer bounds not available')
  const modelBounds = await model.boundingBox()
  assert.ok(modelBounds, 'Model bounds not available')
  const clip = {
    ...composerBounds,
    height:
      Math.max(composerBounds.y + composerBounds.height, modelBounds.y + modelBounds.height) -
      composerBounds.y
  }
  await page.screenshot({ path: join(profile, 'native-controls.png'), clip })
  const hidden = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().every((window) => !window.isVisible())
  )
  assert.ok(hidden, 'Acceptance must not show windows')
  const after = await page.evaluate(async () => ({
    nativeIds: (await window.api.sessionRuntime.list('workbuddy', { limit: 100 })).sessions
      .map((entry) => entry.session_id)
      .sort(),
    managedIds: (await window.api.managedAgents.list()).map((entry) => entry.id).sort()
  }))
  assert.deepEqual(after.nativeIds, original.nativeIds, 'Original native identities changed')
  assert.deepEqual(after.managedIds, original.managedIds, 'Managed identities changed')
  writeFileSync(
    proofPath,
    JSON.stringify(
      {
        status: 'passed',
        stage,
        observedAt: new Date().toISOString(),
        originalDirectoryOpened: true,
        nativeComposerVisible: true,
        modelChoiceCount,
        nativeModelDirectoryCount: refreshedModelCount,
        modelMenuIdleSdkReplacementVerified: true,
        originalDirectoryIdentityPreserved: true,
        permissionVisible,
        thoughtVisible,
        allWindowsHidden: hidden,
        modelTurns: 0,
        createdAgents: 0,
        createdProviderSessions: 0,
        conversationPayloadExported: false,
        screenshot: join(profile, 'native-controls.png')
      },
      null,
      2
    )
  )
  console.log(JSON.stringify({ status: 'passed', receipt: proofPath }))
} catch (error) {
  const diagnostics = await page
    ?.evaluate(async () => {
      const result = await window.api.sessionRuntime.list('workbuddy', { limit: 100 })
      let controls
      let controlError
      const row = result.sessions?.[0]
      if (row) {
        try {
          const value = await window.api.nativeChat.getControls({
            agent: 'workbuddy',
            sessionId: row.session_id,
            cwd: row.cwd
          })
          controls = value?.options.map((option) => ({
            id: option.id,
            category: option.category,
            count: option.kind.type === 'select' ? option.kind.choices.length : 0
          }))
        } catch (error) {
          controlError = String(error).split('\n')[0]
        }
      }
      return {
        controls,
        controlError,
        ok: result.ok,
        count: result.sessions?.length ?? null,
        message: result.message,
        selected: document
          .querySelector('[data-agent-session-system=workbuddy]')
          ?.getAttribute('aria-current'),
        instanceCount: document.querySelectorAll('[data-agent-instance]').length,
        composerCount: document.querySelectorAll('[data-composer-scope-key]').length,
        textareas: [...document.querySelectorAll('textarea')].map((node) => ({
          placeholder: node.getAttribute('placeholder'),
          disabled: node.disabled
        })),
        menuTriggerLabels: [...document.querySelectorAll('button[aria-haspopup=menu]')]
          .map((node) => node.getAttribute('aria-label'))
          .slice(-10)
      }
    })
    .catch(() => null)
  writeFileSync(
    proofPath,
    JSON.stringify(
      {
        status: 'failed',
        stage,
        diagnostics,
        message: error instanceof Error ? error.message.split('\n')[0] : String(error)
      },
      null,
      2
    )
  )
  console.error(JSON.stringify({ status: 'failed', stage, receipt: proofPath }))
  process.exitCode = 1
} finally {
  if (app) {
    const child = app.process()
    if (child.exitCode === null) {
      await Promise.race([app.close(), once(child, 'exit')])
    }
    if (child.exitCode !== null) {
      const proof = JSON.parse(readFileSync(proofPath, 'utf8'))
      writeFileSync(
        proofPath,
        JSON.stringify({ ...proof, isolatedElectronProcessClosed: true }, null, 2)
      )
      // Electron is already closed; terminate only this isolated controller if its protocol promise remains pending.
      process.exit(process.exitCode ?? 0)
    }
  }
}
