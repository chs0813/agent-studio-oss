// Hidden installed-app probe: create one isolated Studio Agent and verify a real reply.
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import {
  closeValidationSpawnedProcess,
  cleanupValidationDaemons
} from './codex-validation-process-shutdown.mjs'
import {
  hashAcceptanceFile,
  writeAcceptanceStageReceipt
} from './agent-studio-hidden-cdp-acceptance.mjs'
import { inspectNativeChatTraceTurn } from './native-chat-trace-turn-receipt.mjs'

const app = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
const data = process.env.ORCA_ACCEPTANCE_DATA_DIR
const system = process.env.SYSTEM
const modelLabel = process.env.ORCA_ACCEPTANCE_MODEL_LABEL
const effortLabel = process.env.ORCA_ACCEPTANCE_EFFORT_LABEL
const expectedEffortPicker = process.env.ORCA_ACCEPTANCE_EXPECT_EFFORT_PICKER
const reopenOnly = process.env.ORCA_ACCEPTANCE_REOPEN_ONLY === '1'
const agentName = process.env.ORCA_ACCEPTANCE_AGENT_NAME?.trim() || `Studio ${system} canary`
const receiptPath = process.env.ORCA_ACCEPTANCE_STAGE_RECEIPT
const stageId = process.env.ORCA_ACCEPTANCE_STAGE_ID ?? `native-chat-${system}`
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT ?? '9487')
if (!data || !['claude', 'hermes', 'openclaw', 'codex', 'grok'].includes(system)) {
  throw new Error('Set isolated ORCA_ACCEPTANCE_DATA_DIR and SYSTEM')
}
const directory = resolve(data)
const realProfiles = ['agent-studio', 'orca'].map((name) =>
  resolve(join(homedir(), 'Library', 'Application Support', name))
)
if (
  realProfiles.some((profile) => directory === profile || directory.startsWith(`${profile}${sep}`))
) {
  throw new Error('Acceptance data must be isolated from real application profiles')
}
const executable = `${app}/Contents/MacOS/Agent Studio`
if (!existsSync(executable)) {
  throw new Error(`Acceptance app is missing: ${executable}`)
}
const shots = join(directory, 'shots')
mkdirSync(shots, { recursive: true })
const token = `STUDIO_CHAT_CANARY_${system.toUpperCase()}_${Date.now()}`
const tokenRef = createHash('sha256').update(token).digest('hex').slice(0, 12)
const tokenMarkerPath = join(directory, `acceptance-last-native-chat-turn-${system}.json`)
const appAsarPath = join(app, 'Contents', 'Resources', 'app.asar')
if (!existsSync(appAsarPath)) {
  throw new Error(`Acceptance app archive is missing: ${appAsarPath}`)
}

const emitReceipt = async (assertions) => {
  const appAsarSha256 = await hashAcceptanceFile(appAsarPath)
  const result = { status: 'ok', system, agentName, appAsarSha256, assertions }
  writeAcceptanceStageReceipt({
    path: receiptPath,
    stageId,
    assertions: { ...assertions, appAsarSha256 },
    identities: {
      providers: [{ provider: system }],
      sessions: [{ provider: system, sessionTitle: agentName }],
      runs: [],
      tasks: [],
      artifacts: []
    }
  })
  console.log(JSON.stringify(result))
}
const child = spawn(
  executable,
  [`--user-data-dir=${directory}`, `--remote-debugging-port=${port}`],
  {
    env: {
      ...process.env,
      NODE_OPTIONS: undefined,
      ORCA_USER_DATA_PATH: directory,
      ORCA_DEV_USER_DATA_PATH: directory,
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    },
    stdio: 'ignore',
    detached: true
  }
)
let browser
let page
let stage = 'connect'
try {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      break
    } catch {
      await new Promise((done) => setTimeout(done, 1000))
    }
  }
  if (!browser) {
    throw new Error('CDP unavailable')
  }
  for (let attempt = 0; attempt < 80; attempt += 1) {
    page = browser.contexts().flatMap((context) => context.pages())[0]
    if (page) {
      break
    }
    await new Promise((done) => setTimeout(done, 250))
  }
  if (!page) {
    throw new Error('Renderer unavailable')
  }
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(1500)
  stage = 'onboarding'
  const overlay = page.locator('[data-onboarding-overlay]')
  if (await overlay.isVisible().catch(() => false)) {
    const yolo = overlay.getByRole('checkbox', { name: /Yolo|危险地跳过权限检查/i })
    if (await yolo.isChecked().catch(() => false)) {
      await yolo.uncheck()
    }
  }
  for (let step = 0; step < 6 && (await overlay.isVisible().catch(() => false)); step += 1) {
    const next = overlay
      .getByRole('button', { name: /Continue|继续|Add your first project|添加第一个项目/ })
      .first()
    if (!(await next.isVisible().catch(() => false))) {
      break
    }
    await next.click()
    await page.waitForTimeout(350)
  }
  await overlay.waitFor({ state: 'hidden', timeout: 20_000 })
  const dialogOverlay = page.locator('[data-slot="dialog-overlay"]')
  if (await dialogOverlay.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape')
  }

  stage = 'create_agent'
  const chats = page.getByText(/^(Agent chats|智能体会话)$/).first()
  await chats.click()
  await page.locator(`[data-agent-session-system="${system}"]`).click()
  await page
    .waitForFunction(
      () => !document.querySelector('[data-agent-session-pane] .animate-pulse'),
      undefined,
      { timeout: 20_000 }
    )
    .catch(() => undefined)
  if (reopenOnly) {
    stage = 'reopen_history'
    if (!existsSync(tokenMarkerPath)) {
      throw new Error(`Missing prior send marker for ${system}`)
    }
    const priorTurn = JSON.parse(readFileSync(tokenMarkerPath, 'utf8'))
    if (priorTurn.system !== system || priorTurn.agentName !== agentName) {
      throw new Error(`Prior send marker does not match ${system}/${agentName}`)
    }
    const priorTokenRef = createHash('sha256')
      .update(String(priorTurn.token ?? ''))
      .digest('hex')
      .slice(0, 12)
    if (priorTokenRef !== priorTurn.tokenRef) {
      throw new Error(`Prior send marker token ref is invalid for ${system}`)
    }
    await page
      .locator('[data-agent-instance]')
      .filter({ has: page.getByText(agentName, { exact: true }) })
      .first()
      .click()
    const reopened = page.locator('[data-native-chat-root="true"]:visible').first()
    await reopened.waitFor({ state: 'visible', timeout: 30_000 })
    await reopened.getByText(priorTurn.token, { exact: true }).first().waitFor({ timeout: 30_000 })
    if (system === 'codex') {
      const visibleHistory = await reopened.locator('[data-native-chat-scroll]').innerText()
      if (
        visibleHistory.includes('Codex Global Startup') ||
        visibleHistory.includes('<environment_context>')
      ) {
        throw new Error('Codex host bootstrap leaked into conversation history')
      }
      const promptCount = visibleHistory.split(`仅回复 ${priorTurn.token}`).length - 1
      const tokenCount = visibleHistory.split(priorTurn.token).length - 1
      if (promptCount !== 1 || tokenCount < 2) {
        throw new Error(
          `Codex history has an unexpected prior prompt/reply count: ${promptCount}/${tokenCount}`
        )
      }
    }
    if (process.env.ORCA_ACCEPTANCE_INSPECT_COMPOSER === '1') {
      const add = reopened.getByRole('button', { name: /^(Add|添加)$/ }).first()
      await add.click()
      const menu = page.getByRole('menu')
      await menu.getByRole('menuitem', { name: /^(File|文件)$/ }).waitFor({ state: 'visible' })
      await menu.getByRole('menuitem', { name: /^(Folder|文件夹)$/ }).waitFor({ state: 'visible' })
      await page.keyboard.press('Escape')
      await reopened
        .getByRole('button', { name: /dictation|语音|听写/i })
        .waitFor({ state: 'visible' })
      await reopened
        .getByText(/上下文用量|上一回合|Context usage|Last turn|Last round/i)
        .first()
        .waitFor({ state: 'visible' })
    }
    let attachmentConsumed = false
    if (process.env.ORCA_ACCEPTANCE_ATTACHMENT_FILE) {
      stage = 'attachment'
      const attachmentPath = process.env.ORCA_ACCEPTANCE_ATTACHMENT_FILE
      const attachmentToken = process.env.ORCA_ACCEPTANCE_ATTACHMENT_TOKEN
      if (!existsSync(attachmentPath) || !attachmentToken) {
        throw new Error('Attachment acceptance requires an existing file and expected token')
      }
      const agent = (await page.evaluate(() => window.api.managedAgents.list())).find(
        (item) => item.system === system && item.displayName === agentName
      )
      if (!agent?.providerSession?.id) {
        throw new Error('Attachment acceptance could not resolve the existing provider session')
      }
      const sent = await page.evaluate(
        ({ agent, filePath, fileName, model }) =>
          window.api.nativeChat.send(
            agent.system,
            agent.providerSession.id,
            'Read the attached text file and reply with only its complete uppercase marker line.',
            {
              managedAgentId: agent.id,
              attachments: [{ kind: 'file', path: filePath, name: fileName }],
              ...(model ? { model } : {})
            }
          ),
        {
          agent,
          filePath: attachmentPath,
          fileName: basename(attachmentPath),
          model: process.env.ORCA_ACCEPTANCE_ATTACHMENT_MODEL
        }
      )
      if (!sent.ok) {
        throw new Error(`Attachment send rejected: ${sent.error}`)
      }
      const deadline = Date.now() + 120_000
      while (Date.now() < deadline) {
        const history = await page.evaluate(
          ({ agent, id }) => window.api.nativeChat.readSession(agent, id, 50),
          { agent: system, id: agent.providerSession.id }
        )
        if (
          'messages' in history &&
          history.messages.some(
            (message) =>
              message.role === 'assistant' &&
              message.blocks.some(
                (block) => block.type === 'text' && block.text.includes(attachmentToken)
              )
          )
        ) {
          attachmentConsumed = true
          break
        }
        await page.waitForTimeout(500)
      }
      if (!attachmentConsumed) {
        throw new Error('Provider did not return the marker from the attached file')
      }
    }
    const selected = await reopened
      .getByRole('button', { name: /Next turn model|下一回合模型/i })
      .getAttribute('aria-label')
    if (system === 'claude' && !selected?.trim()) {
      throw new Error('Reopened Claude chat shows no model')
    }
    const historyNotice = await page
      .locator('[data-agent-session-pane] .text-destructive')
      .first()
      .textContent()
      .catch(() => null)
    const historySources =
      process.env.ORCA_ACCEPTANCE_DIAGNOSE_HISTORY === '1'
        ? await page.evaluate(async (agent) => {
            const probe = async (name, request) => {
              const start = performance.now()
              try {
                const result = await Promise.race([
                  request(),
                  new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('probe_timeout')), 45_000)
                  )
                ])
                return {
                  name,
                  status: result.ok === false ? 'rejected' : 'ok',
                  ms: Math.round(performance.now() - start),
                  count: result.sessions?.length ?? 0
                }
              } catch (error) {
                return {
                  name,
                  status: 'failed',
                  ms: Math.round(performance.now() - start),
                  code: String(error instanceof Error ? error.message : error).slice(0, 100)
                }
              }
            }
            return Promise.all([
              probe('aiVault', () =>
                window.api.aiVault.listSessions({ limit: 1000, agents: [agent] })
              ),
              probe('runtime', () => window.api.sessionRuntime.list(agent, { limit: 50 }))
            ])
          }, system)
        : null
    if (process.env.ORCA_ACCEPTANCE_DIAGNOSE_DOM === '1') {
      console.log(
        JSON.stringify(
          await page.evaluate(() => {
            const targets = [...document.querySelectorAll('*')].filter(
              (node) => node.childElementCount === 0 && node.textContent?.trim() === 'Terminal 2'
            )
            return targets.map((node) => ({
              leaf: node.outerHTML.slice(0, 400),
              parents: [
                ...(function* () {
                  let parent = node.parentElement
                  for (
                    let index = 0;
                    index < 5 && parent;
                    index += 1, parent = parent.parentElement
                  ) {
                    yield {
                      tag: parent.tagName,
                      className: parent.className,
                      html: parent.outerHTML.slice(0, 220)
                    }
                  }
                })()
              ]
            }))
          })
        )
      )
    }
    await page.screenshot({ path: join(shots, `${system}-reopen.png`) })
    if (historyNotice) {
      throw new Error(
        `History source warning after reopening ${system}: ${historyNotice}; sources=${JSON.stringify(historySources)}`
      )
    }
    await emitReceipt({
      directorySelection: true,
      reopenedHistory: true,
      replyVisible: true,
      canaryTokenRef: priorTurn.tokenRef,
      historySourceWarningAbsent: historyNotice === null,
      attachmentConsumed
    })
  } else {
    const existingAgent = page
      .locator('[data-agent-instance]:not([disabled])')
      .filter({ has: page.getByText(agentName, { exact: true }) })
      .first()
    const reusedExistingAgent = await existingAgent.isVisible().catch(() => false)
    if (reusedExistingAgent) {
      await existingAgent.click()
    } else {
      await page.locator('[data-create-managed-agent]').click()
      await page.locator('[data-create-agent-name]').fill(agentName)
      await page.locator('[data-create-agent-submit]').click()
      await page.locator('[data-create-managed-agent-dialog]').waitFor({ state: 'hidden' })
    }
    const root = page.locator('[data-native-chat-root="true"]:visible').first()
    await root.waitFor({ state: 'visible', timeout: 30_000 })
    const modelPicker = root.getByRole('button', {
      name: /Next turn model|下一回合模型/i
    })
    await modelPicker.waitFor({ state: 'visible', timeout: 20_000 })
    if (system === 'claude' && !modelLabel) {
      const selected = await modelPicker.getAttribute('aria-label')
      if (!selected?.trim()) {
        throw new Error('Claude chat shows no model')
      }
    }
    if (modelLabel) {
      await modelPicker.click()
      await page.getByRole('menuitem', { name: modelLabel, exact: true }).click()
      if (!(await modelPicker.getAttribute('aria-label'))?.includes(modelLabel)) {
        throw new Error(`Requested model was not selected: ${modelLabel}`)
      }
    }
    const effortPicker = root.getByRole('button', {
      name: /Next turn effort|下一回合思考|下一回合推理/i
    })
    if (expectedEffortPicker === 'present') {
      await effortPicker.waitFor({ state: 'visible', timeout: 20_000 })
    } else if (
      expectedEffortPicker === 'absent' &&
      (await effortPicker.isVisible().catch(() => false))
    ) {
      throw new Error(`Unsupported effort picker is visible for ${system}`)
    }
    if (effortLabel) {
      await effortPicker.click()
      await page.getByRole('menuitem', { name: effortLabel, exact: true }).click()
      if (!(await effortPicker.getAttribute('aria-label'))?.includes(effortLabel)) {
        throw new Error(`Requested effort was not selected: ${effortLabel}`)
      }
    }
    const selectedModelLabel = await modelPicker.getAttribute('aria-label')
    const selectedEffortLabel = await effortPicker.getAttribute('aria-label').catch(() => null)
    stage = 'send'
    const editor = root.locator('[contenteditable="true"]').first()
    const rowsBeforeSend = await root.locator('[data-native-chat-window] [data-index]').count()
    const tracePath = join(directory, 'logs', 'main.trace.ndjson')
    const traceBoundaryOffset = existsSync(tracePath) ? statSync(tracePath).size : 0
    await editor.fill(`仅回复 ${token}。不要调用工具，不要修改文件。`)
    await page.evaluate(() => {
      const state = { workingSeen: false, stopSeen: false }
      const capture = () => {
        const roots = [...document.querySelectorAll('[data-native-chat-root="true"]')]
        const active = roots.find(
          (candidate) => candidate instanceof HTMLElement && candidate.offsetParent !== null
        )
        if (!(active instanceof HTMLElement)) {
          return
        }
        state.workingSeen ||= active.getAttribute('data-native-chat-working') === 'true'
        const stop = active.querySelector('[data-native-chat-critical-action="stop"]')
        state.stopSeen ||= stop instanceof HTMLElement && stop.offsetParent !== null
      }
      capture()
      const observer = new MutationObserver(capture)
      observer.observe(document.body, { attributes: true, childList: true, subtree: true })
      window.__studioNativeChatAcceptance = { state, observer }
    })
    await root.getByRole('button', { name: /^(Send|发送)$/ }).click()
    await page.waitForFunction(
      (editable) => editable.textContent?.trim() === '',
      await editor.elementHandle(),
      { timeout: 5_000 }
    )
    const draftAfterSend = await editor.textContent()
    await page.waitForFunction(
      () => {
        const acceptance = window.__studioNativeChatAcceptance
        return acceptance?.state.workingSeen === true && acceptance.state.stopSeen === true
      },
      undefined,
      { timeout: 20_000 }
    )
    const activeTurnState = await page.evaluate(() => {
      const acceptance = window.__studioNativeChatAcceptance
      acceptance?.observer.disconnect()
      return acceptance?.state ?? { workingSeen: false, stopSeen: false }
    })
    stage = 'reply'
    await page.waitForFunction(
      (expected) => {
        const rows = Array.from(
          document.querySelectorAll(
            '[data-native-chat-root="true"] [data-native-chat-window] [data-index]'
          )
        )
        return (
          rows.length >= expected.rowsBeforeSend + 2 &&
          rows.at(-1)?.textContent?.includes(expected.token)
        )
      },
      { token, rowsBeforeSend },
      { timeout: Number(process.env.ORCA_ACCEPTANCE_REPLY_TIMEOUT_MS ?? 150_000) }
    )
    await root
      .getByRole('button', { name: /^(Send|发送)$/ })
      .waitFor({ state: 'visible', timeout: 20_000 })
    stage = 'terminal_receipt'
    let correlatedTurn = { status: 'pending', recordsObserved: 0 }
    for (let attempt = 0; attempt < 240; attempt += 1) {
      if (existsSync(tracePath)) {
        correlatedTurn = inspectNativeChatTraceTurn({
          content: readFileSync(tracePath),
          boundaryOffset: traceBoundaryOffset,
          agent: system
        })
        if (['completed', 'interrupted'].includes(correlatedTurn.status)) {
          break
        }
      }
      await page.waitForTimeout(500)
    }
    if (correlatedTurn.status !== 'completed') {
      throw new Error(`Provider turn did not complete: ${correlatedTurn.status}`)
    }
    writeFileSync(
      tokenMarkerPath,
      `${JSON.stringify({ system, agentName, token, tokenRef }, null, 2)}\n`
    )
    const rows = await root.locator('[data-native-chat-window] [data-index]').count()
    await page.screenshot({ path: join(shots, `${system}-reply.png`) })
    await emitReceipt({
      directorySelection: true,
      reusedExistingAgent,
      modelPickerVisible: true,
      selectedModelLabel,
      effortPickerExpectation: expectedEffortPicker ?? 'unspecified',
      selectedEffortLabel,
      sendAccepted: !draftAfterSend?.trim(),
      workingStateVisible: activeTurnState.workingSeen,
      stopActionVisible: activeTurnState.stopSeen,
      replyVisible: true,
      canaryTokenRef: tokenRef,
      terminalCompleted: true,
      traceBoundaryOffset,
      traceSessionRef: correlatedTurn.sessionRef,
      traceTurnRef: correlatedTurn.turnRef,
      traceRecordsObserved: correlatedTurn.recordsObserved,
      messageRows: rows
    })
  }
} catch (error) {
  await page?.screenshot({ path: join(shots, `${system}-failure.png`) }).catch(() => {})
  console.error(
    JSON.stringify({
      status: 'failed',
      system,
      stage,
      reason: error instanceof Error ? error.message : String(error)
    })
  )
  process.exitCode = 1
} finally {
  await browser?.close().catch(() => {})
  await closeValidationSpawnedProcess(child)
  await cleanupValidationDaemons(directory)
}
