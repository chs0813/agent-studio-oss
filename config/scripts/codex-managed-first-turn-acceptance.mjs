// Signed-candidate, isolated Studio profile acceptance for an empty Codex thread across restarts.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { chromium } from 'playwright-core'
import {
  cleanupValidationDaemons,
  closeValidationSpawnedProcess
} from './codex-validation-process-shutdown.mjs'

const app = process.env.ORCA_ACCEPTANCE_APP
if (!app) {
  throw new Error('ORCA_ACCEPTANCE_APP must identify an exact candidate .app')
}
const executable = join(app, 'Contents', 'MacOS', 'Agent Studio')
const existingRoot = process.env.ORCA_ACCEPTANCE_EXISTING_PROFILE
const root = existingRoot ?? mkdtempSync(join(tmpdir(), 'agent-studio-codex-first-turn-'))
const userData = process.env.ORCA_ACCEPTANCE_PROFILE_DATA_PATH ?? join(root, 'user-data')
const codexHome = process.env.ORCA_ACCEPTANCE_CODEX_HOME ?? join(homedir(), '.codex')
const model = process.env.ORCA_ACCEPTANCE_CODEX_MODEL ?? 'gpt-5.6-luna'
const marker = `STUDIO_FIRST_TURN_${Date.now()}`
const agentId = `codex-first-turn-${Date.now()}`

function assert(value, message) {
  if (!value) {
    throw new Error(message)
  }
}

async function freePort() {
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function launch() {
  const port = await freePort()
  const child = spawn(executable, [`--user-data-dir=${root}`, `--remote-debugging-port=${port}`], {
    env: {
      ...process.env,
      NODE_OPTIONS: undefined,
      CODEX_HOME: codexHome,
      ORCA_CODEX_HOME: undefined,
      ORCA_USER_DATA_PATH: userData,
      ORCA_DEV_USER_DATA_PATH: userData,
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    },
    detached: true,
    stdio: 'ignore'
  })
  let browser
  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    assert(browser, 'candidate CDP did not start')
    let page
    for (let attempt = 0; attempt < 80; attempt += 1) {
      page = browser.contexts().flatMap((context) => context.pages())[0]
      if (page) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    assert(page, 'candidate renderer did not start')
    page.setDefaultTimeout(120_000)
    await page.waitForFunction(() => Boolean(window.api?.managedAgents && window.api?.nativeChat))
    return { child, browser, page }
  } catch (error) {
    await browser?.close().catch(() => {})
    await closeValidationSpawnedProcess(child)
    throw error
  }
}

async function close(running) {
  if (!running) {
    return
  }
  await running.browser.close().catch(() => {})
  await closeValidationSpawnedProcess(running.child)
  await cleanupValidationDaemons(userData)
}

async function completedLifecycle(page, sessionId) {
  return page.evaluate(
    (id) =>
      new Promise((resolve) => {
        let unsubscribe
        const timeout = setTimeout(() => {
          unsubscribe?.()
          resolve(false)
        }, 20_000)
        unsubscribe = window.api.nativeChat.subscribe(
          { subscriptionId: `acceptance-${Date.now()}`, agent: 'codex', sessionId: id },
          (frame) => {
            if (frame.lifecycle?.state !== 'completed') {
              return
            }
            clearTimeout(timeout)
            unsubscribe?.()
            resolve(true)
          }
        )
      }),
    sessionId
  )
}

if (existingRoot) {
  let running
  try {
    running = await launch()
    const agent = await running.page.evaluate(async () =>
      (await window.api.managedAgents.list()).find(
        (entry) => entry.displayName === 'Codex first-turn acceptance'
      )
    )
    assert(
      agent?.providerSessionLifecycle === 'durable',
      'existing acceptance Agent is not durable'
    )
    const sessionId = agent.providerSession?.id
    assert(sessionId, 'existing acceptance Agent has no provider session')
    const verifyOnly = process.env.ORCA_ACCEPTANCE_VERIFY_ONLY === '1'
    if (!verifyOnly) {
      const sent = await running.page.evaluate(
        ({ sessionId, agentId, marker, model }) =>
          window.api.nativeChat.send('codex', sessionId, `Reply exactly ${marker}`, {
            managedAgentId: agentId,
            model
          }),
        { sessionId, agentId: agent.id, marker, model }
      )
      assert(sent.ok, `existing Codex turn rejected: ${sent.error}`)
    }
    assert(
      await completedLifecycle(running.page, sessionId),
      'Codex terminal lifecycle was not completed'
    )
    const beforeRestart = await running.page.evaluate(
      (id) => window.api.nativeChat.readSession('codex', id, 50),
      sessionId
    )
    assert(
      'messages' in beforeRestart &&
        beforeRestart.messages.some(
          (message) =>
            message.role === 'assistant' &&
            JSON.stringify(message.blocks).includes(verifyOnly ? 'STUDIO_FIRST_TURN_' : marker)
        ),
      'completed Codex turn has no readable assistant reply'
    )
    await close(running)
    running = undefined
    running = await launch()
    const afterRestart = await running.page.evaluate(
      (id) => window.api.nativeChat.readSession('codex', id, 50),
      sessionId
    )
    assert(
      await completedLifecycle(running.page, sessionId),
      'terminal lifecycle changed after restart'
    )
    assert(
      'messages' in afterRestart &&
        afterRestart.messages.some(
          (message) =>
            message.role === 'assistant' &&
            JSON.stringify(message.blocks).includes(verifyOnly ? 'STUDIO_FIRST_TURN_' : marker)
        ),
      'completed Codex history was not restored after restart'
    )
    console.log(
      JSON.stringify({
        status: 'passed',
        candidate: app,
        isolatedProfile: root,
        model,
        reusedManagedAgent: true,
        completedTurnAfterRestart: true
      })
    )
  } finally {
    await close(running)
  }
} else {
  let running
  try {
    running = await launch()
    const first = await running.page.evaluate(
      async ({ agentId }) => {
        const now = new Date().toISOString()
        const agent = {
          id: agentId,
          system: 'codex',
          displayName: 'Codex first-turn acceptance',
          workspaceId: 'global-floating-terminal',
          workspacePath: null,
          createdAt: now,
          lastOpenedAt: null,
          tabId: null
        }
        await window.api.managedAgents.upsert(agent)
        const created = await window.api.nativeChat.createSession({
          agent: 'codex',
          managedAgentId: agentId
        })
        const stored = (await window.api.managedAgents.list()).find((item) => item.id === agentId)
        return { created, stored }
      },
      { agentId }
    )
    assert(first.created.ok, `initial thread creation failed: ${first.created.error}`)
    assert(
      first.stored.providerSessionLifecycle === 'pending_first_turn',
      'pending state not durable'
    )
    const firstId = first.created.sessionId
    await close(running)
    running = undefined
    running = await launch()

    const recovered = await running.page.evaluate(
      async ({ agentId }) => {
        const created = await window.api.nativeChat.createSession({
          agent: 'codex',
          managedAgentId: agentId
        })
        const stored = (await window.api.managedAgents.list()).find((item) => item.id === agentId)
        return { created, stored }
      },
      { agentId }
    )
    assert(recovered.created.ok, `empty-thread recovery failed: ${recovered.created.error}`)
    assert(recovered.created.sessionId !== firstId, 'missing-rollout thread was not rebound')
    assert(
      recovered.stored.providerSessionLifecycle === 'pending_first_turn',
      'rebound lost pending state'
    )
    const durableId = recovered.created.sessionId

    const sent = await running.page.evaluate(
      ({ sessionId, agentId, marker, model }) =>
        window.api.nativeChat.send('codex', sessionId, `Reply exactly ${marker}`, {
          managedAgentId: agentId,
          model
        }),
      { sessionId: durableId, agentId, marker, model }
    )
    assert(sent.ok, `Codex first turn rejected: ${sent.error}`)
    let historyConfirmed = false
    for (let attempt = 0; attempt < 90; attempt += 1) {
      const history = await running.page.evaluate(
        (sessionId) => window.api.nativeChat.readSession('codex', sessionId, 50),
        durableId
      )
      if (
        'messages' in history &&
        history.messages.some(
          (message) =>
            message.role === 'assistant' && JSON.stringify(message.blocks).includes(marker)
        )
      ) {
        historyConfirmed = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    assert(historyConfirmed, 'Codex first-turn history did not become readable')
    await close(running)
    running = undefined
    running = await launch()

    const afterRestart = await running.page.evaluate(
      async ({ agentId, sessionId }) => {
        const stored = (await window.api.managedAgents.list()).find((item) => item.id === agentId)
        const created = await window.api.nativeChat.createSession({
          agent: 'codex',
          managedAgentId: agentId
        })
        const history = await window.api.nativeChat.readSession('codex', sessionId, 50)
        return { stored, created, history }
      },
      { agentId, sessionId: durableId }
    )
    assert(afterRestart.stored.providerSessionLifecycle === 'durable', 'accepted turn not durable')
    assert(
      afterRestart.created.ok && afterRestart.created.sessionId === durableId,
      'durable id changed'
    )
    assert(
      'messages' in afterRestart.history &&
        afterRestart.history.messages.some(
          (message) =>
            message.role === 'assistant' && JSON.stringify(message.blocks).includes(marker)
        ),
      'history disappeared after app restart'
    )
    console.log(
      JSON.stringify({
        status: 'passed',
        candidate: app,
        isolatedProfile: root,
        model,
        emptyThreadRebound: true,
        firstTurnDurable: true,
        historyAfterRestart: true
      })
    )
  } finally {
    await close(running)
  }
}
