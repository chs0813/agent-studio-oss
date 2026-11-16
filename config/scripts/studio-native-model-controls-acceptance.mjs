import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright'
import { inspectNativeModelControls } from './native-session-model-controls-ui-acceptance.mjs'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'

const root = process.cwd()
const profile = mkdtempSync(join(tmpdir(), 'studio-model-controls-profile-'))
const evidence =
  process.env.STUDIO_MODEL_CONTROLS_OUTPUT ?? join(tmpdir(), 'studio-model-controls-acceptance')
mkdirSync(evidence, { recursive: true })
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_E2E_HEADLESS: '1',
  ORCA_USER_DATA_PATH: profile,
  ORCA_DEV_USER_DATA_PATH: profile
}
delete env.ELECTRON_RUN_AS_NODE
const receipt = { profile, systems: [], errors: [] }
const stage = (name, system) => {
  receipt.stage = name
  console.log(JSON.stringify({ stage: name, system }))
}
let app
try {
  stage('launch')
  app = await _electron.launch({ args: [root, `--user-data-dir=${profile}`], env, timeout: 60000 })
  stage('renderer')
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.api?.nativeChat))
  await dismissAcceptanceOnboarding({
    page,
    fail: (message) => {
      throw new Error(message)
    }
  })
  for (let i = 0; i < 4; i++) {
    const tip = page.getByRole('button', { name: 'Got it', exact: true })
    if (await tip.count()) {
      await tip.click()
    }
  }
  await page
    .getByText(/^(Agent chats|智能体会话|会话)$/)
    .first()
    .click()
  await page.getByRole('button', { name: /^(Show test sessions|显示测试会话)$/ }).click()
  for (const system of ['claude', 'codex', 'grok', 'hermes', 'openclaw']) {
    try {
      stage('select-system', system)
      await page.locator(`[data-agent-session-system="${system}"]`).click()
      await page
        .locator('[data-agent-instance]:not([disabled])')
        .first()
        .waitFor({ timeout: 30000 })
      const rows = page.locator('[data-agent-instance]:not([disabled])')
      const priorTest = rows.filter({ hasText: new RegExp(`Studio ${system} canary`, 'i') })
      const row = (await priorTest.count()) ? priorTest.first() : rows.first()
      const instanceId = await row.getAttribute('data-agent-instance')
      await row.click()
      stage('open-existing', system)
      await page.locator('[data-native-chat-root="true"]').first().waitFor({ timeout: 30000 })
      await page.waitForTimeout(1200)
      const result = await inspectNativeModelControls(page, system, join(evidence, `${system}.png`))
      receipt.systems.push({ system, instanceId, ...result })
      stage('controls-passed', system)
      await page.keyboard.press('Escape')
      assert.equal(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((window) => window.isVisible())
        ),
        false
      )
    } catch (error) {
      const rows = page.locator('[data-agent-instance]')
      receipt.errors.push({
        system,
        error: error.message,
        discoveredRows: await rows.count(),
        availableRows: await page.locator('[data-agent-instance]:not([disabled])').count()
      })
      await page.keyboard.press('Escape')
    }
  }
  receipt.status = receipt.errors.length === 0 ? 'passed' : 'failed'
  if (receipt.status === 'failed') {
    process.exitCode = 1
  }
} catch (error) {
  receipt.status = 'failed'
  receipt.errors.push(error.message)
  process.exitCode = 1
} finally {
  writeFileSync(join(evidence, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  if (app?.process().exitCode === null) {
    // Read-only controls probe has no pending business mutations. Shutdown lifecycle is a separate GC-4 gate.
    receipt.cleanup = 'explicit_app_exit'
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  }
  writeFileSync(join(evidence, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  process.stdout.write(
    `${JSON.stringify({ status: receipt.status, tested: receipt.systems.map((entry) => entry.system), errors: receipt.errors })}\n`
  )
}
