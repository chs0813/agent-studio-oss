import { verifyHistoryChatSurface } from './agent-studio-history-surface-acceptance.mjs'
// Opens one existing historical Agent session from an isolated profile and proves that its
// central native-chat surface contains durable history. It never sends a prompt or creates a session.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { chromium } from 'playwright-core'
import {
  clickAgentChatsNavigation,
  connectHiddenCdp,
  dismissAcceptanceOnboarding,
  hashAcceptanceFile,
  waitForFirstRendererPage,
  writeAcceptanceStageReceipt
} from './agent-studio-hidden-cdp-acceptance.mjs'
import {
  cleanupValidationDaemons,
  closeValidationSpawnedProcess
} from './codex-validation-process-shutdown.mjs'

const APP = process.env.ORCA_ACCEPTANCE_APP ?? process.env.APP
const EXECUTABLE = process.env.ORCA_ACCEPTANCE_EXECUTABLE
const ENTRY = process.env.ORCA_ACCEPTANCE_ENTRY
const DATA = process.env.ORCA_ACCEPTANCE_DATA_DIR ?? process.env.DATA
const SYSTEM = process.env.SYSTEM
const SESSION_TITLE = process.env.SESSION_TITLE?.trim() || null
const RECEIPT_PATH = process.env.ORCA_ACCEPTANCE_STAGE_RECEIPT
const STAGE_ID = process.env.ORCA_ACCEPTANCE_STAGE_ID ?? `session-history-${SYSTEM}`
const PORT = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9481')

if ((!APP && !EXECUTABLE) || !DATA || !SYSTEM) {
  throw new Error(
    'APP/ORCA_ACCEPTANCE_APP or ORCA_ACCEPTANCE_EXECUTABLE, plus DATA and SYSTEM, are required'
  )
}
if (!['claude', 'hermes', 'openclaw', 'codex', 'grok'].includes(SYSTEM)) {
  throw new Error('SYSTEM must be claude, hermes, openclaw, codex, or grok')
}
if (ENTRY && !EXECUTABLE) {
  throw new Error('ORCA_ACCEPTANCE_ENTRY requires ORCA_ACCEPTANCE_EXECUTABLE')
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

const executable = EXECUTABLE ?? `${APP}/Contents/MacOS/Agent Studio`
if (!existsSync(executable)) {
  throw new Error(`Acceptance executable does not exist: ${executable}`)
}
if (ENTRY && !existsSync(ENTRY)) {
  throw new Error(`Acceptance entry does not exist: ${ENTRY}`)
}

const shots = process.env.ORCA_ACCEPTANCE_SHOTS_DIR ?? join(resolvedData, 'acceptance-shots')
const codexHome =
  process.env.ORCA_ACCEPTANCE_CODEX_HOME ?? join(resolvedData, 'acceptance-codex-home')
const profileData = process.env.ORCA_ACCEPTANCE_PROFILE_DATA_PATH ?? resolvedData
mkdirSync(shots, { recursive: true })
mkdirSync(codexHome, { recursive: true })

const launchArgs = [
  ...(ENTRY ? [ENTRY] : []),
  `--user-data-dir=${resolvedData}`,
  `--remote-debugging-port=${PORT}`
]
const child = spawn(executable, launchArgs, {
  env: {
    ...process.env,
    NODE_OPTIONS: undefined,
    CODEX_HOME: codexHome,
    ORCA_CODEX_HOME: undefined,
    ORCA_USER_DATA_PATH: profileData,
    ORCA_DEV_USER_DATA_PATH: profileData,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1'
  },
  stdio: 'ignore',
  detached: true
})

let browser
let page
let stage = 'connect_cdp'
const failureShot = join(shots, 'session-history-failure.png')

const resolveAppAsar = () => {
  const explicit = process.env.ORCA_ACCEPTANCE_APP_ASAR
  if (explicit) {
    return explicit
  }
  return APP ? join(APP, 'Contents', 'Resources', 'app.asar') : null
}

const fail = (message) => {
  const error = new Error(message)
  error.name = 'SessionHistoryAcceptanceError'
  throw error
}

const findHistoricalEntry = async (activePage) => {
  const entries = activePage.locator(
    '[data-agent-session-pane] [data-agent-instance]:not([disabled])'
  )
  const count = await entries.count()
  let idleCount = 0
  let titleMatchCount = 0
  let match = null
  let firstIdle = null
  for (let index = 0; index < count; index += 1) {
    const entry = entries.nth(index)
    if ((await entry.getAttribute('data-activity')) === 'idle') {
      idleCount += 1
      firstIdle ??= entry
    }
    if (SESSION_TITLE) {
      const title = await entry.locator('span').first().textContent()
      if (title?.includes(SESSION_TITLE)) {
        titleMatchCount += 1
        match ??= entry
      }
    } else {
      match ??= entry
    }
  }
  if (!SESSION_TITLE && firstIdle) {
    match = firstIdle
  }
  return { count, idleCount, titleMatchCount, match }
}

const waitForHistoricalEntry = async (activePage) => {
  const deadline = Date.now() + 90_000
  let refreshAttempts = 0
  let directory = { count: 0, idleCount: 0, titleMatchCount: 0, match: null }
  while (Date.now() < deadline) {
    await activePage
      .waitForFunction(
        () => !document.querySelector('[data-agent-session-pane] .animate-pulse'),
        undefined,
        { timeout: 20_000 }
      )
      .catch(() => undefined)
    directory = await findHistoricalEntry(activePage)
    if (directory.match) {
      return { ...directory, refreshAttempts }
    }

    const refresh = activePage
      .locator('[data-agent-session-pane] button:has(.lucide-refresh-cw)')
      .first()
    if (
      (await refresh.isVisible().catch(() => false)) &&
      (await refresh.isEnabled().catch(() => false))
    ) {
      await refresh.click()
      refreshAttempts += 1
    }
    await activePage.waitForTimeout(Math.min(5_000, Math.max(0, deadline - Date.now())))
  }
  return { ...directory, refreshAttempts }
}

try {
  browser = await connectHiddenCdp({ chromium, port: PORT, fail })
  stage = 'wait_renderer'
  page = await waitForFirstRendererPage({ browser, fail })
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(1500)
  await dismissAcceptanceOnboarding({ page, fail })
  await page.waitForFunction(
    () => /Agent chats|智能体会话/.test(document.body.innerText ?? ''),
    undefined,
    { timeout: 20_000 }
  )

  if (process.env.EXPECT_ROOM_DETAILS === '1') {
    stage = 'room_details_switch'
    await clickAgentChatsNavigation({ page, fail, labels: ['Rooms', '协作 Room'] })
    const rooms = page.locator('[data-room-list-item]')
    await rooms.first().waitFor({ state: 'visible', timeout: 20_000 })
    const roomCount = await rooms.count()
    if (roomCount < 2) {
      fail('Room switching acceptance needs two existing rooms')
    }
    for (const index of [0, 1, 0]) {
      const row = rooms.nth(index)
      const id = await row.getAttribute('data-room-list-item')
      await row.click()
      await page.locator('[data-room-open-details]').click()
      await page.waitForFunction(
        (roomId) => {
          const target = document.querySelector('[data-business-details-target]')
          return (
            target
              ?.querySelector('[data-room-context-id]')
              ?.getAttribute('data-room-context-id') === roomId
          )
        },
        id,
        { timeout: 20_000 }
      )
      if (await page.locator('[data-room-detail-pane] [data-room-context-id]').count()) {
        fail('Room details duplicated in the central conversation')
      }
    }
    await page.screenshot({ path: join(shots, 'room-details-right.png') })
    console.log(
      'ROOM_DETAILS_STATUS:',
      JSON.stringify({ roomCount, switchAndReturn: true, singleRightTarget: true })
    )
  }

  if (process.env.EXPECT_WORKFLOW_DETAILS === '1') {
    stage = 'workflow_details_switch'
    await clickAgentChatsNavigation({ page, fail, labels: ['Workflow', 'Workflows', '工作流'] })
    await page.locator('[data-business-open-details]').click()
    const runs = page.locator('[data-workflow-run-id]')
    const expectEmpty = process.env.EXPECT_WORKFLOW_EMPTY_DETAILS === '1'
    await page.locator('[data-workflow-context-id]').waitFor({ state: 'visible' })
    if (!expectEmpty) {
      await runs.first().waitFor({ state: 'visible', timeout: 20_000 })
    }
    const runCount = await runs.count()
    if (expectEmpty && runCount !== 0) {
      fail('Expected an empty Workflow snapshot')
    }
    for (const index of runCount > 1 ? [0, 1, 0] : runCount ? [0] : []) {
      const row = runs.nth(index)
      const id = await row.getAttribute('data-workflow-run-id')
      await row.click()
      await page.waitForFunction(
        (runId) =>
          document
            .querySelector('[data-business-details-target] [data-workflow-context-id]')
            ?.getAttribute('data-workflow-context-id') === runId,
        id,
        { timeout: 20_000 }
      )
    }
    if (await page.locator('[data-room-context-id]').count()) {
      fail('Room details leaked into Workflow')
    }
    if ((await page.locator('[data-workflow-context-id]').count()) !== 1) {
      fail('Workflow details duplicated')
    }
    if (expectEmpty) {
      await page
        .locator('[data-business-details-target] [data-workflow-context-id="none"]')
        .waitFor({ state: 'visible' })
      if (await page.locator('[data-workflow-topology]').count()) {
        fail('Empty Workflow showed a stale canvas')
      }
    } else {
      await page.locator('[data-workflow-topology]').waitFor({ state: 'visible', timeout: 20_000 })
      if (await page.locator('[data-workflow-draft-section]').evaluate((node) => node.open)) {
        fail('Draft form displaced the selected run canvas')
      }
      await page.locator('[data-workflow-topology]').scrollIntoViewIfNeeded()
    }
    await page.screenshot({ path: join(shots, 'workflow-details-right.png') })
    console.log(
      'WORKFLOW_DETAILS_STATUS:',
      JSON.stringify({
        runCount,
        canvasVisible: !expectEmpty,
        emptyStateOnly: expectEmpty,
        singleRightTarget: true,
        switchAndReturn: runCount > 1
      })
    )
  }

  stage = 'open_agent_directory'
  await clickAgentChatsNavigation({ page, fail })
  if (await page.locator('[data-room-context-id]').count()) {
    fail('Room details survived leaving the Room page')
  }
  if (await page.locator('[data-workflow-context-id]').count()) {
    fail('Workflow details survived leaving Workflow')
  }
  await page.locator('[data-agent-session-pane]').waitFor({ state: 'visible', timeout: 20_000 })
  const systemButton = page.locator(`[data-agent-session-system="${SYSTEM}"]`)
  await systemButton.click({ timeout: 20_000 })
  await page.waitForFunction(
    (selected) => {
      const button = document.querySelector(`[data-agent-session-system="${selected}"]`)
      return (
        button?.getAttribute('aria-pressed') === 'true' ||
        button?.getAttribute('aria-current') === 'true'
      )
    },
    SYSTEM,
    { timeout: 20_000 }
  )
  await page.waitForFunction(
    () => !document.querySelector('[data-agent-session-pane] .animate-pulse'),
    undefined,
    { timeout: 20_000 }
  )

  stage = 'select_history_entry'
  const directory = await waitForHistoricalEntry(page)
  if (!directory.match) {
    fail('No matching enabled Agent entry was available')
  }
  const selectedTitle = (await directory.match.locator('span').first().textContent())?.trim()
  if (!selectedTitle) {
    fail('Selected Agent entry did not expose a title')
  }
  const selectedAgentId = await directory.match.getAttribute('data-agent-instance')
  if (!selectedAgentId) {
    fail('Selected Agent entry did not expose its binding id')
  }
  await page.screenshot({ path: join(shots, 'session-history-directory.png') })
  await directory.match.click({ timeout: 20_000 })

  stage = 'wait_central_chat'
  const chatRoot = page.locator('[data-native-chat-root="true"]:visible').first()
  await chatRoot.waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('[data-native-chat-root="true"]')).some(
        (root) =>
          root instanceof HTMLElement &&
          root.offsetParent !== null &&
          root.querySelectorAll('[data-native-chat-window] [data-index]').length > 0
      ),
    undefined,
    { timeout: 60_000 }
  )
  const messageRows = await chatRoot.locator('[data-native-chat-window] [data-index]').count()
  const collectionVisible = await page.locator('[data-agent-session-pane]').isVisible()
  if (process.env.EXPECT_PERSISTENT_COLLECTION === '1' && !collectionVisible) {
    fail('Selecting a conversation dismissed the collection')
  }
  if (process.env.EXPECT_PERSISTENT_COLLECTION === '1') {
    if (await page.locator('[data-tab-group-strip-id]:visible').count()) {
      fail('Chat mode still exposes the workspace tab strip')
    }
  }
  const centralStatus = {
    system: SYSTEM,
    directoryCount: directory.count,
    eligibleCandidateCount: directory.count,
    idleCandidateCount: directory.idleCount,
    titleFilterApplied: SESSION_TITLE !== null,
    titleMatchCount: directory.titleMatchCount,
    refreshAttempts: directory.refreshAttempts,
    chatVisible: await chatRoot.isVisible(),
    collectionVisible,
    messageRows
  }
  await verifyHistoryChatSurface({
    page,
    fail,
    selectedAgentId,
    chatRoot,
    shots,
    centralStatus,
    selectedTitle
  })
  if (process.env.EXPECT_UNBOUND_TOOL_CONTEXT === '1') {
    await page
      .locator('[data-right-tool-context="unbound"]')
      .waitFor({ state: 'visible', timeout: 10_000 })
    centralStatus.unboundToolContext = true
  }
  const details = page.locator('[data-agent-chat-context-tab]')
  let initialDetailsTab = null
  if (process.env.EXPECT_AGENT_DETAILS === '1') {
    await details.waitFor({ state: 'visible' })
    initialDetailsTab = await details.getAttribute('data-agent-chat-context-tab')
    if (!initialDetailsTab || initialDetailsTab === 'none') {
      fail('Selected Agent details missing')
    }
    await page.locator('[data-agent-artifacts-state]').waitFor({ state: 'visible' })
    centralStatus.agentDetailsVisible = true
  }
  const expectedArtifactUri = process.env.EXPECT_ARTIFACT_URI
  if (expectedArtifactUri) {
    await page
      .locator('[data-agent-artifacts-state="ready"]')
      .getByText(expectedArtifactUri, { exact: true })
      .waitFor({ state: 'visible', timeout: 20_000 })
    centralStatus.sessionArtifactVisible = true
    if (process.env.EXPECT_ARTIFACT_OPEN_BUTTON === '1') {
      await page
        .locator('[data-open-session-artifact]')
        .waitFor({ state: 'visible', timeout: 20_000 })
      centralStatus.sessionArtifactOpenButtonVisible = true
    }
  }
  if (process.env.SECOND_SESSION_TITLE) {
    stage = 'switch_history_and_return'
    const firstText = await chatRoot.locator('[data-native-chat-window]').innerText()
    const editor = page
      .locator('[data-native-chat-root="true"]:visible [contenteditable="true"]')
      .first()
    const draftBefore = await editor.innerText()
    const draftMarker = 'Unsent local navigation acceptance draft'
    await editor.fill(draftMarker)
    const firstTitle = await directory.match.locator('span').first().textContent()
    const entries = page.locator('[data-agent-session-pane] [data-agent-instance]:not([disabled])')
    const clickTitle = async (title) => {
      for (let index = 0; index < (await entries.count()); index += 1) {
        const entry = entries.nth(index)
        if ((await entry.locator('span').first().textContent())?.trim() === title.trim()) {
          await entry.click()
          return
        }
      }
      fail('Requested second or return entry was unavailable')
    }
    await clickTitle(process.env.SECOND_SESSION_TITLE)
    await page.waitForFunction(
      (previous) => {
        return [...document.querySelectorAll('[data-native-chat-root="true"]')].some((root) => {
          const history = root.querySelector('[data-native-chat-window]')
          return (
            root instanceof HTMLElement &&
            root.offsetParent !== null &&
            history instanceof HTMLElement &&
            history.innerText.length > 0 &&
            history.innerText !== previous
          )
        })
      },
      firstText,
      { timeout: 60_000 }
    )
    if ((await editor.innerText()).includes(draftMarker)) {
      fail('Draft leaked into the second conversation')
    }
    if (initialDetailsTab) {
      const current = await details.getAttribute('data-agent-chat-context-tab')
      if (!current || current === 'none' || current === initialDetailsTab) {
        fail('Agent details did not follow selection')
      }
    }
    if (!firstTitle) {
      fail('First entry title unavailable')
    }
    if (
      expectedArtifactUri &&
      (await page.getByText(expectedArtifactUri, { exact: true }).count())
    ) {
      fail('Artifact leaked into second conversation')
    }
    await clickTitle(firstTitle)
    await page.waitForFunction(
      (previous) => {
        const roots = [...document.querySelectorAll('[data-native-chat-root="true"]')]
        return roots.some(
          (root) =>
            root instanceof HTMLElement &&
            root.offsetParent !== null &&
            root.querySelector('[data-native-chat-window]')?.textContent?.replace(/\s/g, '') ===
              previous.replace(/\s/g, '')
        )
      },
      firstText,
      { timeout: 60_000 }
    )
    if (!(await page.locator('[data-agent-session-pane]').isVisible())) {
      fail('Collection disappeared during switching')
    }
    if (
      initialDetailsTab &&
      (await details.getAttribute('data-agent-chat-context-tab')) !== initialDetailsTab
    ) {
      fail('Agent details did not return with conversation')
    }
    if ((await editor.innerText()) !== draftMarker) {
      fail('First conversation draft was lost')
    }
    if (expectedArtifactUri) {
      await page
        .getByText(expectedArtifactUri, { exact: true })
        .waitFor({ state: 'visible', timeout: 20_000 })
    }
    await editor.fill(draftBefore)
    await page.waitForFunction(
      (original) => {
        return [...document.querySelectorAll('[data-native-chat-root="true"]')].some((root) => {
          const input = root.querySelector('[contenteditable="true"]')
          return (
            root instanceof HTMLElement &&
            root.offsetParent !== null &&
            input instanceof HTMLElement &&
            input.innerText.trim() === original.trim()
          )
        })
      },
      draftBefore,
      { timeout: 5000 }
    )
    centralStatus.switchAndReturn = true
    centralStatus.draftIsolation = true
  }
  if (process.env.EXPECT_RESPONSIVE_LAYOUT === '1') {
    stage = 'responsive_layout'
    const original = page.viewportSize()
    const observations = []
    for (const width of [1360, 1100, 900, 760]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(250)
      const region = page.locator('[data-collection-mode]')
      const mode = await region.getAttribute('data-collection-mode')
      const suppressed = await page
        .locator('[data-agent-chat-right-suppressed]')
        .getAttribute('data-agent-chat-right-suppressed')
      if (width <= 900 && mode !== 'overlay') {
        fail('Narrow collection did not become overlay')
      }
      if (width <= 1100 && suppressed !== 'true') {
        fail('Narrow right sidebar was not suppressed')
      }
      if (mode === 'overlay') {
        await page.locator('button[data-collection-open-trigger]').click()
        if (!(await region.isVisible())) {
          fail('Collection overlay did not open')
        }
        await page.keyboard.press('Escape')
        if (await region.isVisible()) {
          fail('Collection overlay did not close')
        }
      }
      if (!(await chatRoot.isVisible())) {
        fail('Responsive layout hid the central chat')
      }
      observations.push({ width, mode, suppressed })
      await page.screenshot({ path: join(shots, `session-layout-${width}.png`) })
    }
    await page.setViewportSize(original ?? { width: 1800, height: 1000 })
    await page.waitForTimeout(250)
    if (
      (await page.locator('[data-collection-mode]').getAttribute('data-collection-mode')) !==
      'inline'
    ) {
      fail('Wide collection did not restore')
    }
    if (
      (await page
        .locator('[data-agent-chat-right-suppressed]')
        .getAttribute('data-agent-chat-right-suppressed')) !== 'false'
    ) {
      fail('Wide right sidebar did not restore')
    }
    centralStatus.responsiveLayout = observations
  }
  await page.screenshot({ path: join(shots, 'session-history-central.png') })
  const appAsarPath = resolveAppAsar()
  const appAsarSha256 =
    appAsarPath && existsSync(appAsarPath) ? await hashAcceptanceFile(appAsarPath) : null
  if (RECEIPT_PATH) {
    if (!appAsarSha256) {
      fail('A stage receipt requires ORCA_ACCEPTANCE_APP or ORCA_ACCEPTANCE_APP_ASAR')
    }
    writeAcceptanceStageReceipt({
      path: RECEIPT_PATH,
      stageId: STAGE_ID,
      assertions: { ...centralStatus, appAsarSha256 },
      identities: {
        providers: [{ provider: SYSTEM }],
        sessions: [{ provider: SYSTEM, sessionTitle: selectedTitle }],
        runs: [],
        tasks: [],
        artifacts: []
      }
    })
  }
  centralStatus.appAsarSha256 = appAsarSha256
  console.log('SESSION_HISTORY_STATUS:', JSON.stringify(centralStatus))
  console.log('SCREENSHOTS:', shots)
} catch (error) {
  if (page) {
    await page.screenshot({ path: failureShot, timeout: 5_000 }).catch(() => undefined)
  }
  console.error(
    'SESSION_HISTORY_FAILURE:',
    JSON.stringify({
      stage,
      errorType: error instanceof Error ? error.name : 'unknown',
      reason:
        error instanceof Error && error.name === 'SessionHistoryAcceptanceError'
          ? error.message
          : undefined
    })
  )
  console.error('FAILURE_SCREENSHOT:', failureShot)
  process.exitCode = 1
} finally {
  await browser?.close().catch(() => undefined)
  await closeValidationSpawnedProcess(child)
  await cleanupValidationDaemons(resolvedData)
}
