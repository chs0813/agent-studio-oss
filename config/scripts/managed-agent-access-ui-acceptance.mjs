import { join } from 'node:path'
import {
  verifyManagedAgentWorkspaceProjectUi,
  verifyManagedAgentWorkspaceProjectRestart
} from './managed-agent-workspace-project-ui-acceptance.mjs'

const agentId = 'installed-codex-ui-seed'

async function openProfile(page) {
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${agentId}"]`).click()
  const panel = page.locator('[data-agent-access]')
  await panel.waitFor({ state: 'visible' })
  return panel
}

export async function verifyManagedAgentAccessUi(
  page,
  directory,
  roomId,
  { reviewCoordination = false } = {}
) {
  const issued = await page.evaluate(
    async ({ roomId, agentId }) => {
      return window.api.roomV2.issueGrant({
        roomId,
        agentId,
        maxRoundTrips: 3,
        idempotencyKey: 'org6-read-only-acceptance'
      })
    },
    { roomId, agentId }
  )
  const panel = await openProfile(page)
  const workspace = panel.locator('[data-agent-access-workspace]')
  await workspace.getByText(/This runtime host|本运行端宿主/, { exact: true }).waitFor()
  await workspace.getByText(/Only reported observations|下方仅显示已报告的观测/).waitFor()
  const runtimeFacts = panel.locator('[data-agent-runtime-facts]').first()
  await runtimeFacts.getByText(/Native session report|原生会话报告/, { exact: true }).waitFor()
  await runtimeFacts.getByText(/^(Not confirmed|无法确认)$/).waitFor()
  await runtimeFacts.getByText(/Reading does not start a session|读取不会启动会话/).waitFor()
  const workspaceFacts = await page.evaluate(async (id) => {
    const directory = await window.api.managedAgents.getDirectory()
    return directory.access?.agents.find((agent) => agent.agentId === id)?.workspace
  }, agentId)
  if (workspaceFacts?.hostId !== 'local') {
    throw new Error('Floating Agent workspace owner was not read from the local runtime')
  }
  const room = panel.locator(`[data-agent-access-room="${roomId}"]`)
  const groupReportTrigger = room.getByRole('button', {
    name: /^(Group session report|群聊会话报告)$/
  })
  await groupReportTrigger.click()
  const groupReport = room.locator('[data-agent-runtime-facts]')
  await groupReport.getByText(/^(Not confirmed|无法确认)$/).waitFor()
  await groupReport.getByText(/this group’s own conversation|本群独立会话/).waitFor()
  await groupReport.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'room-runtime-report-light-wide.png') })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.setViewportSize({ width: 900, height: 800 })
  await groupReport.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'room-runtime-report-dark-narrow.png') })
  if (await groupReport.evaluate((element) => element.scrollWidth > element.clientWidth)) {
    throw new Error('Group runtime report overflowed the narrow panel')
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await groupReportTrigger.click()
  await room
    .locator('[data-agent-access-grant]')
    .getByText(/Post to group.*Wake member|群内发言.*唤醒成员/)
    .waitFor()
  if (!issued.actions?.includes('room.post') || issued.actions.includes('task.dispatch')) {
    throw new Error('Ordinary Room grant action set was not preserved')
  }
  const executionProject = await verifyManagedAgentWorkspaceProjectUi(page, directory)
  const duties = page.locator('[data-agent-profile-duties]')
  await duties.fill('ORG6 unsaved input must survive permission refresh')
  await panel.locator('[data-agent-access-refresh]').click()
  await panel.locator('[data-agent-access-refresh]').waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('[data-agent-access-refresh]')?.disabled)
  if ((await duties.inputValue()) !== 'ORG6 unsaved input must survive permission refresh') {
    throw new Error('Permission refresh replaced profile draft')
  }
  if (await panel.locator('input, select, textarea').count()) {
    throw new Error('Read-only permissions panel has mutation controls')
  }
  const before = await page.evaluate(() => window.api.managedAgents.getDirectory())
  const hostPolicies = before.access?.agents.map(({ agentId, hostPolicy }) => ({
    agentId,
    hostPolicy
  }))
  const codexPolicy = hostPolicies?.find((entry) => entry.agentId === agentId)?.hostPolicy
  const grokPolicy = hostPolicies?.find(
    (entry) => entry.agentId === 'installed-grok-ui-seed'
  )?.hostPolicy
  if (
    codexPolicy?.generalApproval !== 'decline' ||
    codexPolicy.toolBridge !== 'thread-scoped' ||
    grokPolicy?.generalApproval !== 'cancelled' ||
    grokPolicy.toolBridge !== 'room-namespace' ||
    codexPolicy.sandboxOverride !== null ||
    grokPolicy.sandboxOverride !== null
  ) {
    throw new Error('Native bridge policy facts disagree with the registered adapters')
  }
  const policyPanel = panel.locator('[data-agent-host-policy]')
  await policyPanel.getByText(/no general approval UI|未接通用审批界面/).waitFor()
  await policyPanel
    .getByText(/No override; native runtime configuration applies|未覆盖；沿用原生运行端配置/)
    .waitFor()
  await room.locator('[data-agent-access-manage]').click()
  const controls = room.locator('[data-agent-access-controls]')
  await controls.getByRole('button', { name: /^(Revoke|撤销)$/ }).waitFor()
  if (await controls.getByText('UI acceptance grok', { exact: true }).count()) {
    throw new Error('Agent-scoped permission controls exposed another member')
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'workspace-policy-light-wide.png') })
  await policyPanel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'native-policy-light-wide.png') })
  await runtimeFacts.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'runtime-report-light-wide.png') })
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'access-light-wide.png') })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.setViewportSize({ width: 900, height: 800 })
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'workspace-policy-dark-narrow.png') })
  await policyPanel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'native-policy-dark-narrow.png') })
  await runtimeFacts.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'runtime-report-dark-narrow.png') })
  if (await runtimeFacts.evaluate((element) => element.scrollWidth > element.clientWidth)) {
    throw new Error('Native runtime report overflowed the narrow layout')
  }
  if (await policyPanel.evaluate((element) => element.scrollWidth > element.clientWidth)) {
    throw new Error('Native policy facts overflowed the narrow layout')
  }
  const workspaceOverflow = await workspace.evaluate(
    (element) => element.scrollWidth > element.clientWidth
  )
  if (workspaceOverflow) {
    throw new Error('Workspace policy facts overflowed the narrow layout')
  }
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'access-dark-narrow.png') })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await controls.getByRole('button', { name: /^(Revoke|撤销)$/ }).click()
  await room.getByText(/No Agent action grant|未授予 Agent 动作权限/).waitFor()
  const revokedGrants = await page.evaluate(
    ({ roomId }) => window.api.roomV2.listGrants({ roomId }),
    { roomId }
  )
  if (revokedGrants.some((entry) => entry.subjectAgentId === agentId)) {
    throw new Error('UI revocation did not reach durable Room authority')
  }
  if (reviewCoordination) {
    await controls.locator('[data-room-grant-purpose]').selectOption('review_coordination')
    await controls.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(directory, 'review-purpose-selected.png') })
    await controls
      .getByRole('button', { name: /^(Grant review coordination|授予评审协调)$/ })
      .click()
  } else {
    await controls.getByRole('button', { name: /^(Authorize once|授权 1 次)$/ }).click()
  }
  await room
    .locator('[data-agent-access-grant]')
    .getByText(/Post to group.*Wake member|群内发言.*唤醒成员/)
    .waitFor()
  const currentGrant = (
    await page.evaluate(({ roomId }) => window.api.roomV2.listGrants({ roomId }), { roomId })
  ).find((entry) => entry.subjectAgentId === agentId)
  const expectedActions = reviewCoordination
    ? ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance']
    : ['room.post', 'room.wake']
  if (
    !currentGrant ||
    currentGrant.maxRoundTrips !== 1 ||
    currentGrant.remainingRoundTrips !== 1 ||
    JSON.stringify(currentGrant.actions) !== JSON.stringify(expectedActions)
  ) {
    throw new Error('Agent profile controls did not issue the selected existing grant purpose')
  }
  if (reviewCoordination) {
    await controls.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(directory, 'review-grant-light-wide.png') })
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.setViewportSize({ width: 900, height: 800 })
    await controls.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(directory, 'review-grant-dark-narrow.png') })
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await page.setViewportSize({ width: 1440, height: 1000 })
  }
  if ((await duties.inputValue()) !== 'ORG6 unsaved input must survive permission refresh') {
    throw new Error('Grant management replaced the unsaved Agent profile')
  }
  const after = await page.evaluate(() => window.api.managedAgents.getDirectory())
  if (
    JSON.stringify(before.profiles) !== JSON.stringify(after.profiles) ||
    before.revision !== after.revision
  ) {
    throw new Error('Permission reads or revocation mutated Agent profile')
  }
  return {
    agentId,
    roomId,
    grantId: currentGrant.grantId,
    ordinaryActions: issued.actions,
    grantedActions: currentGrant.actions,
    reviewCoordination,
    workspaceFacts,
    executionProject,
    hostPolicies,
    refreshPreservedDraft: true,
    readOnlyFacts: true,
    roomRuntimeReportReadOnly: true,
    grantManagementReused: true,
    issuedThroughUi: true,
    isolatedToSelectedAgent: true,
    revocationReflected: true,
    profileUnchanged: true,
    providerTurnsRun: 0,
    before,
    after
  }
}

export async function verifyManagedAgentAccessRestart(page, previous) {
  const panel = await openProfile(page)
  const executionProject = await verifyManagedAgentWorkspaceProjectRestart(
    page,
    previous.executionProject
  )
  const room = panel.locator(`[data-agent-access-room="${previous.roomId}"]`)
  await room.getByRole('button', { name: /^(Group session report|群聊会话报告)$/ }).click()
  await room
    .locator('[data-agent-runtime-facts]')
    .getByText(/^(Not confirmed|无法确认)$/)
    .waitFor()
  await room.getByRole('button', { name: /^(Group session report|群聊会话报告)$/ }).click()
  await room
    .locator('[data-agent-access-grant]')
    .getByText(/Post to group.*Wake member|群内发言.*唤醒成员/)
    .waitFor()
  const snapshot = await page.evaluate(() => window.api.managedAgents.getDirectory())
  const agent = snapshot.access?.agents.find((entry) => entry.agentId === previous.agentId)
  const hostPolicies = snapshot.access?.agents.map(({ agentId, hostPolicy }) => ({
    agentId,
    hostPolicy
  }))
  if (JSON.stringify(hostPolicies) !== JSON.stringify(previous.hostPolicies)) {
    throw new Error('Restart native bridge facts disagree with the registered adapters')
  }
  if (
    !agent?.capabilities?.send ||
    JSON.stringify(agent.workspace) !== JSON.stringify(previous.workspaceFacts) ||
    !snapshot.access.roomAuthorityAvailable ||
    agent.rooms.find((entry) => entry.roomId === previous.roomId)?.grants.length !== 1 ||
    agent.rooms.find((entry) => entry.roomId === previous.roomId)?.grants[0]?.grantId !==
      previous.grantId ||
    JSON.stringify(
      agent.rooms.find((entry) => entry.roomId === previous.roomId)?.grants[0]?.actions
    ) !== JSON.stringify(previous.grantedActions)
  ) {
    throw new Error('Restart access facts disagree with durable authority')
  }
  if (previous.reviewCoordination) {
    await room
      .locator('[data-agent-access-grant]')
      .getByText(/Dispatch task.*Advance workflow|派发任务.*推进工作流/)
      .waitFor()
    await room.locator('[data-agent-access-manage]').click()
    const controls = room.locator('[data-agent-access-controls]')
    await controls.getByRole('button', { name: /^(Revoke|撤销)$/ }).click()
    await room.getByText(/No Agent action grant|未授予 Agent 动作权限/).waitFor()
    await controls.locator('[data-room-grant-purpose]').selectOption('room')
    await controls.getByRole('button', { name: /^(Authorize once|授权 1 次)$/ }).click()
    await room
      .locator('[data-agent-access-grant]')
      .getByText(/Post to group.*Wake member|群内发言.*唤醒成员/)
      .waitFor()
    const remaining = await page.evaluate(
      ({ roomId }) => window.api.roomV2.listGrants({ roomId }),
      { roomId: previous.roomId }
    )
    const ordinary = remaining.find((entry) => entry.subjectAgentId === previous.agentId)
    if (JSON.stringify(ordinary?.actions) !== JSON.stringify(['room.post', 'room.wake'])) {
      throw new Error('Downgrading the review grant retained coordination rights')
    }
    previous = { ...previous, reviewRemovedAfterRestart: true, ordinaryAfterRestart: ordinary }
  }
  return { ...previous, executionProject, restartPassed: true, restoredAccess: snapshot.access }
}
