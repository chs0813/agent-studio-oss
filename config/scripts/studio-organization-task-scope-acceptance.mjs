import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron } from 'playwright'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { organizationProjectFixtures } from './managed-agent-organization-ui-acceptance.mjs'

const seedReceipt =
  process.env.STUDIO_GROUP_SCOPE_SEED ??
  join(tmpdir(), 'studio-group-organization-acceptance/receipt.json')
const seed = JSON.parse(readFileSync(seedReceipt, 'utf8'))
const profile = mkdtempSync(join(tmpdir(), 'studio-task-scope-profile-'))
const evidence =
  process.env.STUDIO_TASK_SCOPE_OUTPUT ?? join(tmpdir(), 'studio-task-scope-acceptance')
mkdirSync(evidence, { recursive: true })
const dataPath = join(profile, 'profiles/local-default/orca-data.json')
mkdirSync(join(profile, 'profiles/local-default'), { recursive: true })
writeFileSync(
  join(profile, 'orca-profile-index.json'),
  readFileSync(join(seed.profile, 'orca-profile-index.json'))
)
const data = JSON.parse(
  readFileSync(join(seed.profile, 'profiles/local-default/orca-data.json'), 'utf8')
)
Object.assign(data, organizationProjectFixtures(profile, false))
const directory = data.studioDirectoryGovernance
directory.roles = ['lead', 'development', 'review'].map((id, index) => ({
  id,
  name: id,
  responsibilities: id,
  primaryAgentId: ['gc1-fixture-codex', 'gc1-fixture-claude', 'gc1-fixture-grok'][index]
}))
directory.structurePositions = []
directory.revision += 1
directory.profiles = data.managedAgentInstances.map((agent) => {
  const existing = directory.profiles.find((profile) => profile.agentId === agent.id)
  const role = directory.roles.find((entry) => entry.primaryAgentId === agent.id)
  return {
    ...existing,
    agentId: agent.id,
    revision: existing?.revision ?? 1,
    assignments: [{ projectId: null, roleIds: role ? [role.id] : [], responsibilities: '' }]
  }
})
writeFileSync(dataPath, JSON.stringify(data))
const env = {
  ...process.env,
  ORCA_BACKGROUND_LAUNCH: '1',
  ORCA_E2E_HEADLESS: '1',
  ORCA_USER_DATA_PATH: profile,
  ORCA_DEV_USER_DATA_PATH: profile
}
delete env.ELECTRON_RUN_AS_NODE
const receipt = {
  profile,
  seedReceipt,
  scope: 'isolated metadata and real UI/Kernel grant; no native Agent creation or LLM turn',
  assertions: []
}
let app
let page
async function launch() {
  app = await _electron.launch({
    args: [process.cwd(), `--user-data-dir=${profile}`],
    env,
    timeout: 60000
  })
  page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.api?.roomV2))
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
}
try {
  await launch()
  const loadedDirectory = await page.evaluate(() => window.api.managedAgents.getDirectory())
  assert.equal(loadedDirectory.roles.length, 3)
  const created = await page.evaluate(() =>
    window.api.roomV2.createRoom({
      title: 'Organization task scope acceptance',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['gc1-fixture-codex', 'gc1-fixture-claude', 'gc1-fixture-grok'],
      idempotencyKey: 'scope-room'
    })
  )
  const roomId = created.room.id
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator('[data-organization-view="list"]').click()
  await page.locator('[data-directory-agent="gc1-fixture-codex"]').click()
  await page.locator(`[data-agent-access-room="${roomId}"] [data-agent-access-manage]`).click()
  const controls = page.locator(`[data-agent-access-room="${roomId}"] [data-agent-access-controls]`)
  await controls.locator('[data-room-grant-purpose]').selectOption('review_coordination')
  await controls.getByRole('checkbox', { name: /按岗位持续发起任务/ }).check()
  await controls.getByLabel(/^(工作项目|Work project)$/).selectOption('org1-business-project')
  await controls.getByLabel(/^(协调岗位|Coordinator role)$/).selectOption('lead')
  await controls.getByLabel(/^(执行岗位|Executor role)$/).selectOption('development')
  await controls.getByLabel(/^(审核岗位|Reviewer role)$/).selectOption('review')
  await controls.getByRole('button', { name: '新增通知规则' }).click()
  await controls.getByLabel('触发事件').selectOption('execution_failed')
  await controls.getByLabel('development', { exact: true }).check()
  await controls.getByLabel('review', { exact: true }).check()
  await controls.getByRole('button', { name: '新增通知规则' }).click()
  await controls.getByLabel('触发事件').nth(1).selectOption('execution_unresponsive')
  await controls.getByLabel('提醒等待时长（秒）').fill('120')
  assert.equal(
    await controls.getByRole('checkbox', { name: '通知当前上级（按组织关系）' }).nth(1).isChecked(),
    true
  )
  await page.screenshot({ path: join(evidence, 'feedback-rules-configured.png') })
  await controls.getByRole('button', { name: /^(授予评审协调|Grant review coordination)$/ }).click()
  await controls.getByText(/任务持续运行，直到撤销授权/).waitFor()
  const grants = await page.evaluate((id) => window.api.roomV2.listGrants({ roomId: id }), roomId)
  const grant = grants.find((entry) => entry.subjectAgentId === 'gc1-fixture-codex')
  assert.deepEqual(grant.organizationTasks, {
    projectId: 'org1-business-project',
    coordinatorRoleId: 'lead',
    executorRoleIds: ['development'],
    reviewerRoleIds: ['review'],
    maxRework: 2,
    feedbackRoutes: [
      {
        id: grant.organizationTasks.feedbackRoutes[0].id,
        event: 'execution_failed',
        targetRoleIds: ['development', 'review'],
        includeSupervisor: true
      },
      {
        id: grant.organizationTasks.feedbackRoutes[1].id,
        event: 'execution_unresponsive',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 120
      }
    ]
  })
  assert.ok(grant.organizationTasks.feedbackRoutes[0].id)
  receipt.assertions.push(
    'custom event rule targets multiple chosen roles and keeps a stable rule ID'
  )
  receipt.assertions.push(
    'supervisor-only no-progress reminder stores the human-selected 120-second delay'
  )
  assert.equal(grant.remainingTasks, undefined)
  assert.ok(grant.actions.includes('task.dispatch'))
  receipt.assertions.push(
    'one UI configuration permits ongoing tasks in the selected project/roles without a new quota'
  )
  await page.screenshot({ path: join(evidence, 'scope-configured.png') })
  await app.close()
  app = undefined
  await launch()
  const restored = await page.evaluate((id) => window.api.roomV2.listGrants({ roomId: id }), roomId)
  assert.deepEqual(
    restored.find((entry) => entry.grantId === grant.grantId)?.organizationTasks,
    grant.organizationTasks
  )
  receipt.assertions.push('same human grant and role scope restored after source app restart')
  const revoked = await page.evaluate(
    ({ roomId, grantId }) => window.api.roomV2.revokeGrant({ roomId, grantId }),
    {
      roomId,
      grantId: grant.grantId
    }
  )
  assert.equal(revoked.status, 'revoked')
  assert.equal(
    (await page.evaluate((id) => window.api.roomV2.listGrants({ roomId: id }), roomId)).some(
      (entry) => entry.grantId === grant.grantId && entry.status === 'active'
    ),
    false
  )
  receipt.assertions.push('existing revoke action ends ongoing task authority')
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) => window.isVisible())
    ),
    false
  )
  receipt.assertions.push('no visible desktop window')
  receipt.status = 'passed'
} catch (error) {
  receipt.status = 'failed'
  receipt.error = error.message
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
      error: receipt.error,
      evidence
    })
  )
}
