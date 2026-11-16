import { join } from 'node:path'

const name = 'Organization directory creation acceptance'
export async function verifyOrganizationDirectoryCreate(page, directory) {
  const before = await page.evaluate(async () => ({
    agents: await window.api.managedAgents.list(),
    directory: await window.api.managedAgents.getDirectory()
  }))
  let created = before.agents.find((a) => a.displayName === name)
  const createdNew = !created
  const project = before.directory.projects[0]
  if (!project) {
    throw new Error('Reuse an existing project fixture')
  }
  if (!created) {
    await page
      .locator('[data-agent-directory] input[aria-label]')
      .first()
      .fill('No matching Agent before creation')
    await page.locator('[data-directory-create-agent]').click()
    const dialog = page.locator('[data-create-managed-agent-dialog]')
    await dialog.locator('[data-create-agent-system-option="codex"]').click()
    await dialog.locator('[data-create-agent-name]').fill(name)
    await dialog.locator('[data-create-agent-open-immediately]').uncheck()
    await dialog.locator('[data-create-agent-more] summary').click()
    await dialog.locator('[data-create-agent-project]').selectOption(project.id)
    await dialog.locator('[data-create-agent-post]').selectOption('studio-role-reviewer')
    await dialog.locator('[data-agent-role-option="studio.evidence-reviewer@1.0.0"]').click()
    await dialog.locator('[data-create-agent-submit]').click()
    await dialog.waitFor({ state: 'hidden' })
    created = (await page.evaluate(() => window.api.managedAgents.list())).find(
      (a) => a.displayName === name
    )
  }
  if (!created) {
    throw new Error('Directory creation did not persist an Agent')
  }
  await page.locator(`[data-directory-agent="${created.id}"]`).waitFor({ state: 'visible' })
  await page.locator(`[data-directory-agent="${created.id}"]`).click()
  const current = await page.evaluate(
    async (id) => ({
      agents: await window.api.managedAgents.list(),
      profile: (await window.api.managedAgents.getDirectory()).profiles.find(
        (p) => p.agentId === id
      )
    }),
    created.id
  )
  if (
    created.system !== 'codex' ||
    created.tabId !== null ||
    created.providerSession ||
    !current.profile?.assignments.some(
      (a) => a.projectId === null && a.roleIds.includes('studio-role-reviewer')
    ) ||
    !current.profile?.assignments.some((a) => a.projectId === project.id)
  ) {
    throw new Error('Created configuration incomplete or unexpectedly launched')
  }
  if (current.profile.roleTemplate?.templateId !== 'studio.evidence-reviewer') {
    throw new Error('Directory creation lost selected template')
  }
  await page.screenshot({ path: join(directory, 'organization-directory-created-agent.png') })
  return {
    status: 'passed',
    createdNew,
    id: created.id,
    createdAt: created.createdAt,
    projectId: project.id,
    noProviderStarted: true
  }
}
