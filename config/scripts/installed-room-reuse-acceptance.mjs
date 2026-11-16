import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { closeValidationSpawnedProcess } from './codex-validation-process-shutdown.mjs'

const data = process.env.ORCA_ACCEPTANCE_DATA_DIR
const roomId = process.env.ORCA_ACCEPTANCE_ROOM_ID
const createRoom = process.env.ORCA_ACCEPTANCE_CREATE_ROOM === '1'
const app = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9672')
if (!data?.startsWith('/tmp/agent-studio-') || (!createRoom && !roomId?.startsWith('room-'))) {
  throw new Error('Require an isolated acceptance directory and an existing or new Room')
}

function roomRows(table, selectedRoomId) {
  if (!/^room-[0-9a-f-]+$/.test(selectedRoomId)) {
    throw new Error('Unexpected Room ID format')
  }
  const query =
    table === 'room_deliveries'
      ? `select agent_id,status from room_deliveries where room_id='${selectedRoomId}'`
      : `select agent_id,status from room_conversation_bindings where room_id='${selectedRoomId}'`
  const result = spawnSync('sqlite3', ['-json', join(data, 'room-v2.sqlite'), query], {
    encoding: 'utf8'
  })
  if (result.status !== 0 || result.error) {
    throw new Error(`Cannot inspect Room ${table} state: ${result.stderr ?? result.error}`)
  }
  return JSON.parse(result.stdout || '[]')
}

function persistence(selectedRoomId) {
  return {
    deliveries: roomRows('room_deliveries', selectedRoomId),
    bindings: roomRows('room_conversation_bindings', selectedRoomId)
  }
}

async function launch() {
  const child = spawn(
    join(app, 'Contents', 'MacOS', 'Agent Studio'),
    [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`],
    {
      env: {
        ...process.env,
        NODE_OPTIONS: undefined,
        ORCA_CODEX_HOME: undefined,
        ORCA_USER_DATA_PATH: join(data, 'user-data'),
        ORCA_BACKGROUND_LAUNCH: '1',
        ORCA_E2E_HEADLESS: '1'
      },
      stdio: 'ignore',
      detached: true
    }
  )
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
    if (!browser) {
      throw new Error('CDP unavailable')
    }
    const page = browser.contexts().flatMap((context) => context.pages())[0]
    if (!page) {
      throw new Error('renderer unavailable')
    }
    await page.waitForFunction(() => Boolean(window.api?.roomV2 && window.api?.managedAgents))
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
}

async function matchingEvents(page, roomId, token) {
  return page.evaluate(
    async ({ roomId, token }) => {
      const result = await window.api.roomV2.listEvents({ roomId, limit: 100 })
      const matches = result.events.filter(
        (event) => event.agentExchange?.phase === 'response' && event.body === token
      )
      const requests = result.events.filter(
        (event) => event.agentExchange?.phase === 'request' && event.body?.includes(token)
      )
      return { requestCount: requests.length, responseCount: matches.length }
    },
    { roomId, token }
  )
}

let running
let activeRoomId = roomId
try {
  running = await launch()
  const runKey = Date.now()
  const token = `INSTALLEDROOM${runKey}`
  const prepared = await running.page.evaluate(
    async ({ roomId, createRoom, runKey, token }) => {
      const agents = await window.api.managedAgents.list()
      const grok = agents.find((agent) => agent.id.startsWith('installed-grok-'))
      const codex = agents.find((agent) => agent.id.startsWith('installed-codex-'))
      if (!grok?.providerSession?.id || !codex?.providerSession?.id) {
        return { error: 'existing Grok or Codex session missing' }
      }
      const selectedRoomId = createRoom
        ? (
            await window.api.roomV2.createRoom({
              title: `Installed Room acceptance ${runKey}`,
              defaultPolicy: 'mention_only',
              memberAgentIds: [grok.id, codex.id],
              idempotencyKey: `installed-room-${runKey}`
            })
          ).room.id
        : roomId
      await window.api.roomV2.issueGrant({
        roomId: selectedRoomId,
        agentId: grok.id,
        maxRoundTrips: 1,
        idempotencyKey: `installed-grant-${runKey}`
      })
      const event = await window.api.roomV2.appendMessage({
        roomId: selectedRoomId,
        targetAgentId: grok.id,
        idempotencyKey: `installed-start-${runKey}`,
        body:
          `你是 Grok，负责发起一次跨 Agent 提问。不要调用任何工具。` +
          `你的最终回复必须只有一行，原样写出：@${codex.displayName} 请只回复 ${token}`
      })
      return { roomId: selectedRoomId, grokId: grok.id, codexId: codex.id, event }
    },
    { roomId, createRoom, runKey, token }
  )
  if (prepared.error) {
    throw new Error(prepared.error)
  }
  activeRoomId = prepared.roomId
  const wake = await running.page.evaluate(
    (event) => window.api.roomV2.deliverMessage(event),
    prepared.event
  )
  if (wake.state === 'rejected') {
    throw new Error(`Room wake rejected: ${wake.reason ?? 'unknown'}`)
  }

  let events = { requestCount: 0, responseCount: 0 }
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    events = await matchingEvents(running.page, activeRoomId, token)
    if (events.requestCount === 1 && events.responseCount === 1) {
      break
    }
    await running.page.waitForTimeout(500)
  }
  if (events.requestCount !== 1 || events.responseCount !== 1) {
    throw new Error(`Room exchange incomplete: ${JSON.stringify(events)}`)
  }

  let settled = persistence(activeRoomId)
  const settleDeadline = Date.now() + 120_000
  while (Date.now() < settleDeadline) {
    settled = persistence(activeRoomId)
    if (
      settled.deliveries.length >= 3 &&
      settled.deliveries.every((delivery) => delivery.status === 'completed') &&
      settled.bindings.length === 2 &&
      settled.bindings.every((binding) => binding.status === 'active')
    ) {
      break
    }
    await running.page.waitForTimeout(500)
  }
  if (
    settled.deliveries.length < 3 ||
    settled.deliveries.some((delivery) => delivery.status !== 'completed') ||
    settled.bindings.length !== 2 ||
    settled.bindings.some((binding) => binding.status !== 'active')
  ) {
    throw new Error(`Room turns were not terminal before shutdown: ${JSON.stringify(settled)}`)
  }

  await running.page.getByText('协作 Room', { exact: true }).first().click()
  await running.page
    .locator(`[data-room-list-item="${activeRoomId}"]`)
    .waitFor({ state: 'visible' })
  await running.page.locator(`[data-room-list-item="${activeRoomId}"]`).click()
  await close(running)
  running = undefined

  running = await launch()
  const restored = await matchingEvents(running.page, activeRoomId, token)
  const restoredPersistence = persistence(activeRoomId)
  if (restored.requestCount !== 1 || restored.responseCount !== 1) {
    throw new Error(`Room exchange changed after restart: ${JSON.stringify(restored)}`)
  }
  if (
    restoredPersistence.bindings.length !== 2 ||
    restoredPersistence.bindings.some((binding) => binding.status !== 'active')
  ) {
    throw new Error(
      `Room native bindings became stale after restart: ${JSON.stringify(restoredPersistence)}`
    )
  }
  await running.page.getByText('协作 Room', { exact: true }).first().click()
  await running.page
    .locator(`[data-room-list-item="${activeRoomId}"]`)
    .waitFor({ state: 'visible' })
  console.log(
    JSON.stringify({
      status: 'passed',
      roomId: activeRoomId,
      reusedAgents: [prepared.grokId, prepared.codexId],
      requestCount: restored.requestCount,
      responseCount: restored.responseCount,
      terminalDeliveries: settled.deliveries.length,
      activeBindingsAfterRestart: restoredPersistence.bindings.length,
      restartPersisted: true
    })
  )
} finally {
  await close(running)
}
