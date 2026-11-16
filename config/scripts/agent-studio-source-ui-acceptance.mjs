import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from '@stablyai/playwright-test'
import {
  clickAgentChatsNavigation,
  dismissAcceptanceOnboarding
} from './agent-studio-hidden-cdp-acceptance.mjs'

const profile = mkdtempSync(join(tmpdir(), 'agent-studio-source-ui-'))
const fail = (message) => {
  throw new Error(message)
}
let app
let failed = false
try {
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      ORCA_DEV_USER_DATA_PATH: join(profile, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    }
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.api?.aiVault && window.api?.roomV2), {
    timeout: 30_000
  })
  await dismissAcceptanceOnboarding({ page, fail })
  const discovered = await page.evaluate(async () => {
    const result = await window.api.aiVault.listSessions({
      agents: ['claude', 'hermes', 'openclaw', 'codex', 'grok'],
      limit: 1000
    })
    return result.sessions.reduce((counts, session) => {
      counts[session.agent] = (counts[session.agent] ?? 0) + 1
      return counts
    }, {})
  })
  await clickAgentChatsNavigation({ page, fail })
  await page.screenshot({ path: join(profile, 'agent-chats.png') })
  await page.locator('[data-agent-instance]:not([disabled])').first().click()
  const modelPicker = page.getByRole('button', { name: /Agent Gateway Auto/ }).last()
  await modelPicker.waitFor({ state: 'visible', timeout: 20_000 })
  await modelPicker.click()
  await page.getByRole('menuitem', { name: 'MiniMax M3' }).click()
  await page
    .getByRole('button', { name: /MiniMax M3/ })
    .last()
    .waitFor({ state: 'visible' })
  await page.screenshot({ path: join(profile, 'claude-model-selected.png') })
  await page
    .getByText(/^(Collaboration Room|协作 Room|Rooms)$/)
    .first()
    .click()
  await page.locator('[data-room-create-entry]').click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor({ state: 'visible' })
  await dialog.locator('[data-room-candidate-group]').first().waitFor({
    state: 'visible',
    timeout: 30_000
  })
  const groupCounts = await dialog.locator('[data-room-candidate-group]').allTextContents()
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(profile, 'room-candidates.png') })
  if (Object.values(discovered).some((count) => count > 0) && groupCounts.length === 0) {
    fail('AI Vault found sessions, but Room displayed no provider candidate groups')
  }
  await dialog.locator('#room-v2-title').fill('Studio isolated discovered-member acceptance')
  await dialog.getByRole('checkbox').first().click()
  await dialog.getByRole('button', { name: /创建 Room|Create Room/ }).click()
  await dialog.waitFor({ state: 'hidden', timeout: 30_000 })
  const created = await page.evaluate(async () => {
    const rooms = await window.api.roomV2.listRooms()
    const agents = await window.api.managedAgents.list()
    const room = rooms.find(
      (entry) => entry.room.title === 'Studio isolated discovered-member acceptance'
    )
    return {
      roomId: room?.room.id,
      boundAgents: agents.filter((entry) => entry.providerSession?.id).length,
      rooms: rooms.map((entry) => ({ id: entry.room.id, title: entry.room.title }))
    }
  })
  if (!created.roomId || created.boundAgents !== 1 || created.rooms.length !== 1) {
    fail(`Discovered candidate did not create a bound Room: ${JSON.stringify(created)}`)
  }
  const delivery = await page.evaluate(async (roomId) => {
    const snapshot = await window.api.roomV2.getRoom({ roomId })
    const member = snapshot.members.find((entry) => entry.status === 'active')
    if (!member) {
      throw new Error('Room has no active member')
    }
    const event = await window.api.roomV2.appendMessage({
      roomId,
      body: '仅回复 STUDIO_ROOM_MEMBER_OK',
      targetAgentId: member.agentId,
      idempotencyKey: `source-ui-delivery-${roomId}`
    })
    return window.api.roomV2.deliverMessage(event)
  }, created.roomId)
  if (!['accepted', 'starting', 'running', 'completed'].includes(delivery?.state)) {
    fail(`Discovered member Room delivery was not accepted: ${JSON.stringify(delivery)}`)
  }
  console.log(JSON.stringify({ stage: 'room-delivery-accepted', state: delivery.state }))
  let replied = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = await page.evaluate(
      (roomId) => window.api.roomV2.listEvents({ roomId, limit: 100 }),
      created.roomId
    )
    replied = result.events.some(
      (entry) => entry.actor.kind === 'agent' && entry.body?.includes('STUDIO_ROOM_MEMBER_OK')
    )
    if (replied) {
      break
    }
    await page.waitForTimeout(1_000)
  }
  if (!replied) {
    fail(`Discovered member did not post a confirmed Room reply: ${JSON.stringify(delivery)}`)
  }
  await app.close()
  writeFileSync(
    join(profile, 'user-data', 'profiles', 'local-default', 'active-view.json'),
    '{"activeView":"terminal"}\n'
  )
  app = await electron.launch({
    args: [resolve('out/main/index.js')],
    env: {
      ...process.env,
      ORCA_DEV_USER_DATA_PATH: join(profile, 'user-data'),
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_E2E_HEADLESS: '1'
    }
  })
  const reopened = await app.firstWindow()
  await reopened
    .locator('[data-agent-instance]')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
  console.log(
    JSON.stringify({
      status: 'passed',
      discovered,
      groupCounts,
      created,
      delivery,
      startup: 'agent-chats',
      screenshots: profile
    })
  )
} catch (error) {
  failed = true
  console.error(error)
} finally {
  const child = app?.process()
  await Promise.race([app?.close(), new Promise((resolve) => setTimeout(resolve, 5_000))])
  if (child && child.exitCode === null) {
    child.kill('SIGKILL')
  }
}
process.exit(failed ? 1 : 0)
