import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import electronBinary from 'electron'
import { chromium } from 'playwright-core'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { getOrcaElectronLaunchArgs } from '../../tests/e2e/helpers/electron-launch-args.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { getE2ECompletedOnboardingProfile } from '../../tests/e2e/helpers/e2e-completed-onboarding-profile.ts'
import { closeValidationSpawnedProcess } from './codex-validation-process-shutdown.mjs'
import { seedModelQueueFixtures, verifyModelQueueUi } from './room-ui-model-queue-acceptance.mjs'
import { verifyRoomMentionUi } from './room-ui-mention-acceptance.mjs'
import {
  verifyManagedAgentAccessUi,
  verifyManagedAgentAccessRestart
} from './managed-agent-access-ui-acceptance.mjs'
import {
  verifyManagedAgentNameUi,
  verifyManagedAgentNameRestart
} from './managed-agent-name-ui-acceptance.mjs'
import {
  verifyManagedAgentProfileUi,
  verifyManagedAgentProfileRestart
} from './managed-agent-profile-ui-acceptance.mjs'
import {
  verifyManagedAgentRoleTemplateUi,
  verifyManagedAgentRoleTemplateRestart
} from './managed-agent-role-template-ui-acceptance.mjs'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'
import {
  verifyOrganizationModuleUi,
  verifyOrganizationModuleRestart
} from './organization-module-ui-acceptance.mjs'
import {
  verifyManualDutiesUi,
  verifyManualDutiesRestartAndTurn
} from './managed-agent-manual-duties-ui-acceptance.mjs'
import { prepareRoleTemplateGrokFixture } from './managed-agent-role-template-grok-fixture.mjs'
import { prepareRoleTemplateClaudeFixture } from './managed-agent-role-template-claude-fixture.mjs'
import { prepareRoleTemplateHermesFixture } from './managed-agent-role-template-hermes-fixture.mjs'
import { prepareRoleTemplateOpenClawFixture } from './managed-agent-role-template-openclaw-fixture.mjs'
import { verifyRoleTemplateAcceptedRecovery } from './managed-agent-role-template-recovery-acceptance.mjs'
import {
  verifyRoleTemplateRoomTurn,
  verifyRoleTemplateRoomCompletion,
  verifyRoleTemplateRoomRestart
} from './managed-agent-role-template-room-acceptance.mjs'
import {
  organizationProjectFixtures,
  verifyOrganizationUi,
  verifyOrganizationRestart
} from './managed-agent-organization-ui-acceptance.mjs'
import {
  verifyOrganizationEditingUi,
  verifyOrganizationEditingRestart
} from './managed-agent-organization-editing-ui-acceptance.mjs'

const data = process.env.ORCA_ACCEPTANCE_DATA_DIR
const app = process.env.ORCA_ACCEPTANCE_APP ?? '/Applications/Agent Studio.app'
const port = Number(process.env.ORCA_ACCEPTANCE_CDP_PORT || '9674')
const sourceMode = process.env.ORCA_ACCEPTANCE_SOURCE === '1'
const modelQueueFixtures = process.env.ORCA_ACCEPTANCE_MODEL_QUEUE === '1'
const memberMention = process.env.ORCA_ACCEPTANCE_MEMBER_MENTION === '1'
const nameUniqueness = process.env.ORCA_ACCEPTANCE_NAME_UNIQUENESS === '1'
const agentProfile = process.env.ORCA_ACCEPTANCE_AGENT_PROFILE === '1'
const agentAccess = process.env.ORCA_ACCEPTANCE_AGENT_ACCESS === '1'
const manualDuties = process.env.ORCA_ACCEPTANCE_MANUAL_DUTIES === '1'
const organizationModule = process.env.ORCA_ACCEPTANCE_ORGANIZATION_MODULE === '1'
const reviewAccess = process.env.ORCA_ACCEPTANCE_AGENT_REVIEW_ACCESS === '1'
if (reviewAccess && !agentAccess) {
  throw new Error('Review permission acceptance requires the existing Agent access batch')
}
const organizationGraph = process.env.ORCA_ACCEPTANCE_ORGANIZATION_GRAPH === '1'
const organizationEditing = process.env.ORCA_ACCEPTANCE_ORGANIZATION_EDITING === '1'
const roleTemplate = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE === '1'
const roleTemplateLive = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE_LIVE === '1'
const roleTemplateRecheck = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE_RECHECK === '1'
const roleTemplateSystem = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE_SYSTEM || 'codex'
const roleTemplateRoom = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE_ROOM === '1'
const roleTemplateRoomRecheck = process.env.ORCA_ACCEPTANCE_ROLE_TEMPLATE_ROOM_RECHECK === '1'
if (
  roleTemplateRoomRecheck &&
  (!roleTemplateRecheck || !['grok', 'claude', 'hermes', 'openclaw'].includes(roleTemplateSystem))
) {
  throw new Error('Room recovery must be read-only native template recovery')
}
if (
  roleTemplateRoom &&
  ((!roleTemplateLive && !roleTemplateRecheck) ||
    !['grok', 'claude', 'hermes', 'openclaw'].includes(roleTemplateSystem))
) {
  throw new Error('Shared Room template acceptance requires isolated native live acceptance')
}
if (roleTemplateRecheck && (!roleTemplate || roleTemplateLive)) {
  throw new Error('Accepted-context recovery is read-only and must not run live turns')
}
if (roleTemplateLive && !roleTemplate) {
  throw new Error('Live template check requires isolated template UI acceptance')
}
if (
  Number(agentProfile) +
    Number(manualDuties) +
    Number(organizationModule) +
    Number(agentAccess) +
    Number(organizationGraph) +
    Number(organizationEditing) +
    Number(roleTemplate) >
  1
) {
  throw new Error('Run profile and organization acceptance in separate isolated directories')
}
if (!data?.startsWith('/tmp/agent-studio-')) {
  throw new Error('Require an isolated acceptance directory')
}
if (
  (modelQueueFixtures ||
    memberMention ||
    nameUniqueness ||
    agentProfile ||
    manualDuties ||
    organizationModule ||
    agentAccess ||
    organizationGraph ||
    organizationEditing ||
    roleTemplate) &&
  (!sourceMode || process.env.ORCA_ACCEPTANCE_SEED_AGENTS !== '1')
) {
  throw new Error('Extended acceptance requires source mode and isolated fixture Agents')
}
if (sourceMode && !roleTemplateRecheck && !existsSync(join(data, 'user-data', 'orca-data.json'))) {
  mkdirSync(join(data, 'user-data'), { recursive: true })
  writeFileSync(
    join(data, 'user-data', 'orca-data.json'),
    JSON.stringify({
      ...getE2ECompletedOnboardingProfile(),
      ...(agentProfile || organizationGraph || organizationEditing
        ? organizationProjectFixtures(data, organizationGraph || organizationEditing)
        : {})
    })
  )
}
if (modelQueueFixtures) {
  seedModelQueueFixtures(data)
}

let running
let subscriptionFixture

async function launch() {
  const launchEnv = {
    ...process.env,
    NODE_OPTIONS: undefined,
    ELECTRON_RUN_AS_NODE: undefined,
    ORCA_CODEX_HOME: undefined,
    ORCA_USER_DATA_PATH: join(data, 'user-data'),
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1',
    ...subscriptionFixture?.env
  }
  const child = spawnProcess({
    program: sourceMode ? electronBinary : join(app, 'Contents', 'MacOS', 'Agent Studio'),
    args: [
      `--user-data-dir=${data}`,
      `--remote-debugging-port=${port}`,
      ...(sourceMode ? getOrcaElectronLaunchArgs(resolve('out/main/index.js'), false) : [])
    ],
    env: sourceMode
      ? createElectronHomeIsolation({
          inheritedEnv: launchEnv,
          launchEnv: {},
          userDataDir: join(data, 'user-data'),
          extraEnv: { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1' }
        }).env
      : launchEnv,
    stdio: 'ignore',
    detached: process.platform !== 'win32'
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
    if (!browser) {
      throw new Error('CDP unavailable')
    }
    let page
    for (let attempt = 0; attempt < 40; attempt += 1) {
      page = browser.contexts().flatMap((context) => context.pages())[0]
      if (page) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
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

if (roleTemplateRecheck) {
  if (roleTemplateSystem === 'grok') {
    const isolated = createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: join(data, 'user-data')
    })
    subscriptionFixture = prepareRoleTemplateGrokFixture(isolated.isolatedHome, true)
  }
  if (roleTemplateSystem === 'claude') {
    const isolated = createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: join(data, 'user-data')
    })
    subscriptionFixture = prepareRoleTemplateClaudeFixture(isolated.isolatedHome)
  }
  if (roleTemplateSystem === 'hermes') {
    const isolated = createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: join(data, 'user-data')
    })
    subscriptionFixture = prepareRoleTemplateHermesFixture(isolated.isolatedHome, true)
  }
  if (roleTemplateSystem === 'openclaw') {
    const isolated = createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: join(data, 'user-data')
    })
    subscriptionFixture = await prepareRoleTemplateOpenClawFixture(isolated.isolatedHome, true)
  }
  try {
    const privateRecovery = await verifyRoleTemplateAcceptedRecovery({
      launch,
      close,
      directory: data,
      system: roleTemplateSystem
    })
    let roomRecovery = null
    if (roleTemplateRoom) {
      running = await launch()
      const agent = await running.page.evaluate(
        async (system) =>
          (await window.api.managedAgents.list()).find(
            (entry) => entry.displayName === `org5-${system} isolated template Agent`
          ),
        roleTemplateSystem
      )
      const roomTurn = await verifyRoleTemplateRoomTurn(running.page, data, agent.id)
      await close()
      running = await launch()
      roomRecovery = await verifyRoleTemplateRoomRestart(running.page, data, roomTurn)
    }
    if (roleTemplateRoomRecheck) {
      let before = JSON.parse(
        readFileSync(join(data, `org5-${roleTemplateSystem}-room-turn-observed.json`), 'utf8')
      )
      running = await launch()
      if (before.status !== 'passed') {
        before = await verifyRoleTemplateRoomCompletion(
          running.page,
          data,
          before.agentId,
          before.prepared
        )
      }
      roomRecovery = await verifyRoleTemplateRoomRestart(running.page, data, before)
    }
    console.log(
      JSON.stringify({
        status: 'passed',
        privateRecovery,
        roomRecovery,
        providerTurnsRun: roleTemplateRoom ? 1 : 0
      })
    )
  } finally {
    await close(running)
    await subscriptionFixture?.cleanup()
  }
  process.exit(0)
}

try {
  if (roleTemplateLive || manualDuties) {
    const isolated = createElectronHomeIsolation({
      inheritedEnv: process.env,
      launchEnv: {},
      extraEnv: {},
      userDataDir: join(data, 'user-data')
    })
    subscriptionFixture = manualDuties
      ? prepareRoleTemplateSubscriptionFixture(isolated.isolatedHome)
      : roleTemplateSystem === 'grok'
        ? prepareRoleTemplateGrokFixture(isolated.isolatedHome)
        : roleTemplateSystem === 'claude'
          ? prepareRoleTemplateClaudeFixture(isolated.isolatedHome)
          : roleTemplateSystem === 'hermes'
            ? prepareRoleTemplateHermesFixture(isolated.isolatedHome)
            : roleTemplateSystem === 'openclaw'
              ? await prepareRoleTemplateOpenClawFixture(isolated.isolatedHome)
              : prepareRoleTemplateSubscriptionFixture(isolated.isolatedHome)
  }
  running = await launch()
  await running.page.waitForTimeout(1500)
  const overlay = running.page.locator('[data-onboarding-overlay]')
  for (let step = 0; step < 6 && (await overlay.isVisible().catch(() => false)); step += 1) {
    const next = overlay
      .getByRole('button', { name: /Continue|继续|Add your first project|添加第一个项目/ })
      .first()
    if (!(await next.isVisible().catch(() => false))) {
      break
    }
    await next.click()
  }
  await overlay.waitFor({ state: 'hidden', timeout: 20_000 })
  if (
    await running.page
      .locator('[data-slot="dialog-overlay"]')
      .isVisible()
      .catch(() => false)
  ) {
    await running.page.keyboard.press('Escape')
  }
  if (process.env.ORCA_ACCEPTANCE_SEED_AGENTS === '1') {
    await running.page.evaluate(
      async ({ directory, templateSystem }) => {
        const existing = await window.api.managedAgents.list()
        const now = new Date().toISOString()
        for (const system of [
          'grok',
          'codex',
          ...(templateSystem && !['grok', 'codex'].includes(templateSystem) ? [templateSystem] : [])
        ]) {
          if (existing.some((agent) => agent.id === `installed-${system}-ui-seed`)) {
            continue
          }
          await window.api.managedAgents.upsert({
            id: `installed-${system}-ui-seed`,
            system,
            displayName: `UI acceptance ${system}`,
            workspaceId: 'global-floating-terminal',
            workspacePath: directory,
            createdAt: now,
            lastOpenedAt: now,
            tabId: null,
            providerSession: {
              key: system === 'grok' ? 'conversation_id' : 'session_id',
              id: `ui-fixture-${system}-session`
            },
            providerSessionLifecycle: 'durable'
          })
        }
      },
      { directory: data, templateSystem: roleTemplate ? roleTemplateSystem : null }
    )
  }
  const agents = await running.page.evaluate(() => window.api.managedAgents.list())
  const members = [
    agents.find((agent) => agent.id.startsWith('installed-grok-')),
    agents.find((agent) => agent.id.startsWith('installed-codex-'))
  ]
  if (members.some((member) => !member)) {
    throw new Error('Existing Grok or Codex acceptance Agent missing')
  }
  const title = `Installed UI Room ${Date.now()}`
  await running.page
    .getByText(/^(Collaboration Room|协作 Room|Rooms|群聊)$/)
    .first()
    .click()
  await running.page.locator('[data-room-create-entry]').click()
  const dialog = running.page.getByRole('dialog')
  await dialog.locator('#room-v2-title').fill(title)
  for (const member of members) {
    const label = dialog.locator('label').filter({ hasText: member.displayName })
    if ((await label.count()) !== 1) {
      throw new Error(`Ambiguous Room member label: ${member.id}`)
    }
    await label.click()
  }
  await dialog.getByRole('button', { name: /^(Create Room|创建 Room)$/ }).click()
  const row = running.page.locator('[data-room-list-item]').filter({ hasText: title })
  await row.waitFor({ state: 'visible' })
  const roomId = await row.getAttribute('data-room-list-item')
  if (!roomId?.startsWith('room-')) {
    throw new Error('Created Room row has no Room ID')
  }
  const snapshot = await running.page.evaluate(
    (id) => window.api.roomV2.getRoom({ roomId: id }),
    roomId
  )
  const expectedIds = members.map((member) => member.id).sort((a, b) => a.localeCompare(b))
  const actualIds = snapshot.members
    .filter((member) => member.status === 'active')
    .map((member) => member.agentId)
    .sort((a, b) => a.localeCompare(b))
  if (JSON.stringify(actualIds) !== JSON.stringify(expectedIds)) {
    throw new Error(`UI Room members differ: ${JSON.stringify(actualIds)}`)
  }
  const note = `Room acceptance note ${Date.now()}`
  await running.page.locator('textarea').fill(note)
  await running.page.getByRole('button', { name: /^(Send|发送)$/ }).click()
  await running.page
    .locator('[data-room-v2-timeline]')
    .getByText(note, { exact: true })
    .waitFor({ state: 'visible' })
  await running.page.screenshot({ path: join(data, 'room-created-and-note.png') })
  const namesBeforeRestart = nameUniqueness
    ? await verifyManagedAgentNameUi(running.page, data)
    : null
  const profileBeforeRestart = agentProfile
    ? await verifyManagedAgentProfileUi(running.page, data)
    : null
  const accessBeforeRestart = agentAccess
    ? await verifyManagedAgentAccessUi(running.page, data, roomId, {
        reviewCoordination: reviewAccess
      })
    : null
  const manualDutiesBeforeRestart = manualDuties
    ? await verifyManualDutiesUi(running.page, data)
    : null
  const moduleBeforeRestart = organizationModule
    ? await verifyOrganizationModuleUi(running.page, data)
    : null
  const roleTemplateBeforeRestart = roleTemplate
    ? await verifyManagedAgentRoleTemplateUi(
        running.page,
        data,
        roleTemplateLive,
        roleTemplateSystem
      )
    : null
  const organizationBeforeRestart = organizationGraph
    ? await verifyOrganizationUi(running.page, data)
    : organizationEditing
      ? await verifyOrganizationEditingUi(running.page, data)
      : null
  const roomTemplateBeforeRestart = roleTemplateRoom
    ? await verifyRoleTemplateRoomTurn(running.page, data, roleTemplateBeforeRestart.createdAgentId)
    : null
  if (roomTemplateBeforeRestart) {
    const completedState = await running.page.evaluate(async () => ({
      snapshot: await window.api.managedAgents.getDirectory(),
      agents: await window.api.managedAgents.list()
    }))
    Object.assign(roleTemplateBeforeRestart, completedState)
  }
  await close(running)
  running = undefined

  running = await launch()
  await running.page
    .getByText(/^(Collaboration Room|协作 Room|Rooms|群聊)$/)
    .first()
    .click()
  await running.page.locator(`[data-room-list-item="${roomId}"]`).waitFor({ state: 'visible' })
  await running.page.locator(`[data-room-list-item="${roomId}"]`).click()
  const restored = await running.page.evaluate(
    (id) => window.api.roomV2.getRoom({ roomId: id }),
    roomId
  )
  if (
    restored.room.title !== title ||
    restored.members.filter((member) => member.status === 'active').length !== 2
  ) {
    throw new Error('UI-created Room did not survive restart')
  }
  await running.page
    .locator('[data-room-v2-timeline]')
    .getByText(note, { exact: true })
    .waitFor({ state: 'visible' })
  await running.page.screenshot({ path: join(data, 'room-restored.png') })
  const mention = memberMention ? await verifyRoomMentionUi(running.page, data, roomId) : null
  const modelQueue = modelQueueFixtures ? await verifyModelQueueUi(running.page, data) : null
  const observed = {
    status: 'passed',
    sourceMode,
    fixtureParticipants: process.env.ORCA_ACCEPTANCE_SEED_AGENTS === '1',
    roomId,
    reusedAgents: expectedIds,
    testAgentIdentities: await running.page.evaluate(async () =>
      (await window.api.managedAgents.list()).map(({ id, createdAt }) => ({ id, createdAt }))
    ),
    restartPersisted: true,
    userNotePersisted: true,
    providerTurnsRun:
      (roleTemplateBeforeRestart?.providerTurnsRun ?? 0) +
      (manualDutiesBeforeRestart ? 1 : 0) +
      (roomTemplateBeforeRestart?.providerTurnsRun ?? 0),
    subscriptionFixtureModel: subscriptionFixture?.model ?? null,
    organizationModule: moduleBeforeRestart
      ? await verifyOrganizationModuleRestart(running.page, moduleBeforeRestart)
      : null,
    manualDuties: manualDutiesBeforeRestart
      ? await verifyManualDutiesRestartAndTurn(running.page, data, manualDutiesBeforeRestart)
      : null,
    organizationGraph: organizationBeforeRestart
      ? organizationEditing
        ? await verifyOrganizationEditingRestart(running.page, organizationBeforeRestart, data)
        : await verifyOrganizationRestart(running.page, organizationBeforeRestart, data)
      : null,
    agentProfile: profileBeforeRestart
      ? await verifyManagedAgentProfileRestart(running.page, profileBeforeRestart)
      : null,
    agentAccess: accessBeforeRestart
      ? await verifyManagedAgentAccessRestart(running.page, accessBeforeRestart)
      : null,
    roleTemplate: roleTemplateBeforeRestart
      ? await verifyManagedAgentRoleTemplateRestart(running.page, roleTemplateBeforeRestart)
      : null,
    roomRoleTemplate: roomTemplateBeforeRestart
      ? await verifyRoleTemplateRoomRestart(running.page, data, roomTemplateBeforeRestart)
      : null,
    modelQueue,
    memberMention: mention,
    nameUniqueness: namesBeforeRestart
      ? await verifyManagedAgentNameRestart(running.page, namesBeforeRestart)
      : null,
    evidenceDirectory: data
  }
  writeFileSync(join(data, 'acceptance-observed.json'), JSON.stringify(observed, null, 2))
  console.log(JSON.stringify(observed))
} finally {
  await close(running)
  await subscriptionFixture?.cleanup()
}
