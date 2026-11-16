import { join } from 'node:path'
import { profileDirectoryDefinition } from './managed-agent-profile-ui-acceptance.mjs'
import { verifyOrganizationDirectoryCreate } from './organization-directory-create-ui-acceptance.mjs'

const agentId = 'installed-codex-ui-seed'
async function state(page) {
  const s = await page.evaluate(async () => ({
    agents: await window.api.managedAgents.list(),
    directory: await window.api.managedAgents.getDirectory()
  }))
  return { ...s, directory: profileDirectoryDefinition(s.directory) }
}
export async function verifyOrganizationModuleUi(page, directory) {
  const before = await state(page)
  const agent = before.agents.find((a) => a.id === agentId)
  const other = before.agents.find((a) => a.id !== agentId)
  if (!agent || !other) {
    throw new Error('Reuse existing module test Agents')
  }
  const navigation = await page
    .locator('[data-project-extension]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-project-extension')))
  if (
    JSON.stringify(navigation) !==
    JSON.stringify(['agent-chats', 'rooms', 'agent-directory', 'super-factory'])
  ) {
    throw new Error('Navigation order incorrect')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator('[data-directory-create-agent]').click()
  const dialog = page.locator('[data-create-managed-agent-dialog]')
  const systems = await dialog
    .locator('[data-create-agent-system-option]')
    .evaluateAll((options) => options.map((o) => o.getAttribute('data-create-agent-system-option')))
  if (!['claude', 'codex', 'grok', 'hermes', 'openclaw'].every((s) => systems.includes(s))) {
    throw new Error('Missing create system')
  }
  await dialog.locator('[data-create-agent-name]').fill(` ${other.displayName} `)
  await dialog.locator('[data-create-agent-submit]').click()
  await page
    .getByText('通讯录中已存在同名智能体，请换一个名称（不同系统和项目也不能重名）', {
      exact: true
    })
    .waitFor({ state: 'visible' })
  await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click()
  if ((await state(page)).agents.length !== before.agents.length) {
    throw new Error('Duplicate create inserted an Agent')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  const search = page.locator('[data-agent-directory] input[aria-label]').first()
  await search.fill(agent.displayName)
  await page.locator(`[data-directory-agent="${agentId}"]`).waitFor({ state: 'visible' })
  if (await page.locator(`[data-directory-agent="${other.id}"]`).count()) {
    throw new Error('Search did not filter unrelated Agent')
  }
  await search.fill('')
  const project = before.directory.projects.find((p) =>
    before.directory.profiles.some((profile) =>
      profile.assignments.some((a) => a.projectId === p.id)
    )
  )
  if (!project) {
    throw new Error('Missing existing project fixture')
  }
  await page.locator('[data-organization-project-filter]').selectOption(`project:${project.id}`)
  const visible = await page
    .locator('[data-directory-agent]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-directory-agent')))
  const expected = before.directory.profiles
    .filter((p) => p.assignments.some((a) => a.projectId === project.id))
    .map((p) => p.agentId)
  if (JSON.stringify(visible.sort()) !== JSON.stringify(expected.sort())) {
    throw new Error('Project filter differs from saved membership')
  }
  await page.locator('[data-organization-project-filter]').selectOption('all')
  await page.locator('[data-organization-view="graph"]').click()
  await page.locator(`[data-organization-agent="${agentId}"]`).click()
  await page
    .locator(`[data-organization-selected-agent="${agentId}"]`)
    .waitFor({ state: 'visible' })
  await page.locator('[data-organization-project-filter]').selectOption('unassigned')
  await page.locator('[data-organization-edit-layout]').click()
  await page.locator('[data-organization-cancel]').click()
  await page.locator('[data-organization-project-filter]').selectOption('all')
  await page.locator('[data-organization-view="list"]').click()
  await page.locator(`[data-directory-agent="${agentId}"]`).click()
  const name = page.getByRole('textbox', { name: '智能体名称', exact: true })
  await name.fill(other.displayName)
  await page.getByRole('button', { name: '保存名称', exact: true }).click()
  await page
    .locator('[data-agent-directory]')
    .getByRole('alert')
    .filter({ hasText: '同名' })
    .waitFor({ state: 'visible' })
  await name.fill(agent.displayName)
  const editor = page.locator('[data-agent-profile-editor]')
  const original = before.directory.profiles.find((p) => p.agentId === agentId)?.roleTemplate
  for (const selection of [
    'studio.engineering-implementer@1.1.0',
    original ? `${original.templateId}@${original.version}` : ''
  ]) {
    await editor.locator(`[data-agent-role-option="${selection}"]`).click()
    await editor.locator('[data-agent-profile-save]').click()
    await page.waitForFunction(
      async ({ agentId, selection }) => {
        const t = (await window.api.managedAgents.getDirectory()).profiles.find(
          (p) => p.agentId === agentId
        )?.roleTemplate
        return (t ? `${t.templateId}@${t.version}` : '') === selection
      },
      { agentId, selection }
    )
  }
  await editor.locator('[data-agent-profile-duties]').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'organization-module-duties.png') })
  const creation = await verifyOrganizationDirectoryCreate(page, directory)
  const saved = await state(page)
  if (
    saved.agents.length !== before.agents.length + (creation.createdNew ? 1 : 0) ||
    before.agents.some(
      (a) => !saved.agents.some((b) => a.id === b.id && a.createdAt === b.createdAt)
    )
  ) {
    throw new Error('Module UI replaced test identity')
  }
  return {
    creation,
    saved,
    checks: [
      'navigation',
      'duplicate-create-rejected',
      'supported-systems',
      'search',
      'project-filter',
      'graph-opens-same-Agent',
      'layout-cancel',
      'duplicate-rename-rejected',
      'template-save-and-restore'
    ]
  }
}
export async function verifyOrganizationModuleRestart(page, observed) {
  if (JSON.stringify(await state(page)) !== JSON.stringify(observed.saved)) {
    throw new Error('Module state did not survive restart')
  }
  return { status: 'passed', ...observed, restartPersisted: true, providerTurnsRun: 0 }
}
