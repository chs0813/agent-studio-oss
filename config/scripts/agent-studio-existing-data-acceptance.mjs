// Read-only UI acceptance for an already-prepared, isolated Agent Studio profile.
// The app may update that isolated copy while running; this script never copies or opens the real profile.
// APP="/path/to/Agent Studio.app" DATA="/tmp/isolated-profile" EXPECTED_ROOMS=3 node this-script.mjs
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const APP = process.env.ORCA_ACCEPTANCE_APP ?? process.env.APP
const DATA = process.env.ORCA_ACCEPTANCE_DATA_DIR ?? process.env.DATA
const PORT = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9480')
const EXPECTED_ROOMS =
  process.env.EXPECTED_ROOMS === undefined ? null : Number(process.env.EXPECTED_ROOMS)

if (!APP || !DATA) {
  throw new Error('APP/ORCA_ACCEPTANCE_APP and DATA/ORCA_ACCEPTANCE_DATA_DIR are required')
}

const resolvedData = resolve(DATA)
const realProfiles = [
  join(homedir(), 'Library', 'Application Support', 'agent-studio'),
  join(homedir(), 'Library', 'Application Support', 'orca')
].map((profile) => resolve(profile))
if (
  realProfiles.some(
    (profile) => resolvedData === profile || resolvedData.startsWith(`${profile}${sep}`)
  )
) {
  throw new Error('DATA must be an isolated profile, not the real Agent Studio or Orca profile')
}
if (!existsSync(resolvedData)) {
  throw new Error(`Prepared isolated DATA does not exist: ${resolvedData}`)
}

const exe = `${APP}/Contents/MacOS/Agent Studio`
if (!existsSync(exe)) {
  throw new Error(`Agent Studio executable does not exist: ${exe}`)
}
if (EXPECTED_ROOMS !== null && (!Number.isInteger(EXPECTED_ROOMS) || EXPECTED_ROOMS < 0)) {
  throw new Error('EXPECTED_ROOMS must be a non-negative integer')
}
const shots = process.env.ORCA_ACCEPTANCE_SHOTS_DIR ?? join(resolvedData, 'acceptance-shots')
const codexHome = join(resolvedData, 'acceptance-codex-home')
mkdirSync(shots, { recursive: true })
mkdirSync(codexHome, { recursive: true })

const child = spawn(exe, [`--user-data-dir=${resolvedData}`, `--remote-debugging-port=${PORT}`], {
  env: {
    ...process.env,
    NODE_OPTIONS: undefined,
    CODEX_HOME: codexHome,
    ORCA_CODEX_HOME: undefined,
    ORCA_USER_DATA_PATH: resolvedData,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1'
  },
  stdio: 'ignore'
})

let browser
const fail = (message) => {
  const error = new Error(message)
  error.name = 'ExistingDataAcceptanceError'
  throw error
}

const connect = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
    } catch {
      await new Promise((done) => setTimeout(done, 1000))
    }
  }
  fail('CDP did not come up within 40s')
}

const waitForFirstPage = async (connectedBrowser) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const page = connectedBrowser.contexts().flatMap((context) => context.pages())[0]
    if (page) {
      return page
    }
    await new Promise((done) => setTimeout(done, 250))
  }
  fail('Electron renderer page did not appear within 20s of the CDP connection')
}

const clickVisibleLocalizedText = async (page, labels, purpose) => {
  for (const label of labels) {
    const candidate = page.getByText(label, { exact: true }).first()
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.click({ timeout: 20_000 })
      return
    }
  }
  fail(`${purpose} navigation entry was not visible`)
}

const dismissOnboarding = async (page) => {
  const overlay = page.locator('[data-onboarding-overlay]')
  if (!(await overlay.isVisible().catch(() => false))) {
    return
  }
  for (const label of ['Skip', 'Not now', 'Close', '跳过', '以后再说', '关闭']) {
    const button = overlay.getByRole('button', { name: label, exact: true }).first()
    if (await button.isVisible().catch(() => false)) {
      await button.click()
      await overlay.waitFor({ state: 'hidden', timeout: 20_000 })
      return
    }
  }
  for (let step = 0; step < 6 && (await overlay.isVisible().catch(() => false)); step += 1) {
    const continueButton = overlay
      .getByRole('button', { name: /Continue|继续|Add your first project|添加第一个项目/ })
      .first()
    if (!(await continueButton.isVisible().catch(() => false))) {
      break
    }
    await continueButton.click()
    await page.waitForTimeout(400)
  }
  if (await overlay.isVisible().catch(() => false)) {
    fail('Onboarding could not be dismissed in the isolated profile')
  }
  if (
    await page
      .locator('[data-slot="dialog-overlay"]')
      .isVisible()
      .catch(() => false)
  ) {
    await page.keyboard.press('Escape')
  }
}

try {
  browser = await connect()
  const page = await waitForFirstPage(browser)
  await page.waitForLoadState('domcontentloaded')
  await dismissOnboarding(page)
  await page.waitForFunction(
    () => /Rooms|协作 Room/.test(document.body.innerText ?? ''),
    undefined,
    { timeout: 20_000 }
  )

  await clickVisibleLocalizedText(page, ['Rooms', '协作 Room'], 'Rooms')
  await page.locator('[data-room-workspace-page]').waitFor({ state: 'visible', timeout: 20_000 })
  await page.waitForFunction(
    () => {
      const surface = document.querySelector('[data-room-workspace-page]')
      const create = document.querySelector('[data-room-list-pane] [data-room-create-entry]')
      return Boolean(surface?.querySelector('.text-destructive')) || (create && !create.disabled)
    },
    undefined,
    { timeout: 20_000 }
  )
  const roomStatus = await page.evaluate(() => {
    const surface = document.querySelector('[data-room-workspace-page]')
    return {
      ready: Boolean(surface && document.querySelector('[data-room-list-pane]')),
      count: document.querySelectorAll('[data-room-list-pane] [data-room-list-item]').length,
      createVisible: Boolean(
        document.querySelector('[data-room-list-pane] [data-room-create-entry]')
      ),
      errorVisible: Boolean(surface?.querySelector('.text-destructive'))
    }
  })
  await page.screenshot({ path: join(shots, 'existing-data-rooms.png') })
  if (roomStatus.errorVisible) {
    fail('Room surface reported an error')
  }
  if (EXPECTED_ROOMS !== null && roomStatus.count !== EXPECTED_ROOMS) {
    fail(`Room count mismatch: expected ${EXPECTED_ROOMS}, received ${roomStatus.count}`)
  }

  await clickVisibleLocalizedText(page, ['Agent chats', '智能体会话'], 'Agent chats')
  await page.locator('[data-agent-session-pane]').waitFor({ state: 'visible', timeout: 20_000 })
  const agentCounts = {}
  for (const system of ['claude', 'hermes', 'openclaw', 'codex', 'grok']) {
    const button = page.locator(`[data-agent-session-system="${system}"]`)
    await button.click({ timeout: 20_000 })
    await page.waitForFunction(
      (selected) =>
        document
          .querySelector(`[data-agent-session-system="${selected}"]`)
          ?.getAttribute('aria-current') === 'true',
      system,
      { timeout: 20_000 }
    )
    await page.waitForFunction(
      () => !document.querySelector('[data-agent-session-pane] .animate-pulse'),
      undefined,
      { timeout: 20_000 }
    )
    agentCounts[system] = await page.evaluate(() => {
      const pane = document.querySelector('[data-agent-session-pane]')
      return {
        count: pane?.querySelectorAll('[data-agent-instance]').length ?? 0,
        errorVisible: Boolean(pane?.querySelector('.text-destructive'))
      }
    })
    if (agentCounts[system].errorVisible) {
      fail(`Agent directory reported an error for ${system}`)
    }
  }
  const agentStatus = await page.evaluate(() => {
    const pane = document.querySelector('[data-agent-session-pane]')
    return {
      ready: Boolean(pane),
      searchVisible: Boolean(pane?.querySelector('[data-agent-session-search]')),
      createVisible: Boolean(pane?.querySelector('[data-create-managed-agent]'))
    }
  })
  await page.screenshot({ path: join(shots, 'existing-data-agents.png') })

  console.log('ROOM_STATUS:', JSON.stringify(roomStatus))
  console.log('AGENT_STATUS:', JSON.stringify({ ...agentStatus, systems: agentCounts }))
  console.log('SCREENSHOTS:', shots)
} finally {
  await browser?.close().catch(() => undefined)
  child.kill('SIGTERM')
}
