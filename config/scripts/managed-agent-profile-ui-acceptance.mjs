import { join } from 'node:path'

export function profileDirectoryDefinition(snapshot) {
  const definition = { ...snapshot }
  delete definition.access
  return definition
}

export const profileAcceptanceProject = {
  id: 'org1-business-project',
  displayName: 'ORG1 Business Project',
  badgeColor: 'blue',
  sourceRepoIds: [],
  createdAt: 1790985600000,
  updatedAt: 1790985600000
}

export async function verifyManagedAgentProfileUi(page, directory) {
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator('[data-directory-agent="installed-codex-ui-seed"]').click()
  const editor = page.locator('[data-agent-profile-editor]')
  await editor.locator('[data-agent-role-new]').click()
  const roleDialog = page.locator('[data-agent-role-dialog]')
  await roleDialog.locator('[data-agent-role-name]').fill('ORG1 Design')
  await roleDialog.locator('[data-agent-role-duties]').fill('Verify interface usability')
  await roleDialog.locator('[data-agent-role-save]').click()
  await roleDialog.waitFor({ state: 'hidden' })
  const catalog = await page.evaluate(() => window.api.managedAgents.getDirectory())
  const role = catalog.roles.find((entry) => entry.name === 'ORG1 Design')
  if (!role) {
    throw new Error('Custom role was not durably returned')
  }
  await editor.locator('[data-agent-profile-project]').selectOption(profileAcceptanceProject.id)
  await editor.locator(`[data-agent-profile-role="${role.id}"]`).check()
  await editor.locator('[data-agent-profile-duties]').fill('Close ORG1 without permission grants')
  await editor.locator('[data-agent-profile-save]').click()
  await editor.getByRole('status').waitFor({ state: 'visible' })
  await editor.locator('[data-agent-role-catalog] select').selectOption(role.id)
  await roleDialog.locator('[data-agent-role-name]').fill('ORG1 Interface Designer')
  await roleDialog.locator('[data-agent-role-save]').click()
  await roleDialog.waitFor({ state: 'hidden' })
  const external = await page.evaluate(async () => {
    const snapshot = await window.api.managedAgents.getDirectory()
    const profile = snapshot.profiles.find((entry) => entry.agentId === 'installed-codex-ui-seed')
    await window.api.managedAgents.saveProfile({
      agentId: profile.agentId,
      expectedRevision: profile.revision,
      assignments: profile.assignments.map((entry) => ({
        ...entry,
        responsibilities: 'parallel update'
      }))
    })
    return profile
  })
  await editor.locator('[data-agent-profile-duties]').fill('preserved draft')
  await editor.locator('[data-agent-profile-save]').click()
  await editor.getByRole('alert').waitFor({ state: 'visible' })
  if ((await editor.locator('[data-agent-profile-duties]').inputValue()) !== 'preserved draft') {
    throw new Error('Revision conflict discarded input')
  }
  await page.screenshot({ path: join(directory, 'profile-revision-conflict.png') })
  await editor.getByRole('button', { name: /^(载入最新档案|Reload latest)/ }).click()
  await page.waitForFunction(
    () => document.querySelector('[data-agent-profile-duties]')?.value === 'parallel update'
  )
  await editor.locator('[data-agent-profile-duties]').fill('Close ORG1 without permission grants')
  await editor.locator('[data-agent-profile-save]').click()
  await editor.getByRole('status').waitFor({ state: 'visible' })
  await page.screenshot({ path: join(directory, 'project-role-profile-saved.png') })

  await page.locator('[data-project-extension="agent-chats"]').click()
  await page.locator('[data-create-managed-agent]').click()
  const dialog = page.locator('[data-create-managed-agent-dialog]')
  await dialog.locator('[data-create-agent-system-option="codex"]').click()
  await page.screenshot({ path: join(directory, 'create-agent-policy-before-select.png') })
  await dialog.locator('[data-create-agent-codex-policy]').selectOption('read-only')
  await dialog.locator('[data-create-agent-codex-policy]').scrollIntoViewIfNeeded()
  await dialog.evaluate((node) =>
    Promise.all(
      node
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => {}))
    )
  )
  await page.screenshot({ path: join(directory, 'create-agent-readonly-policy.png') })
  await dialog.locator('[data-agent-profile-project]').selectOption(profileAcceptanceProject.id)
  await dialog.locator('[data-create-agent-name]').fill('ORG1 isolated creator')
  await dialog.locator('[data-create-agent-open-immediately]').uncheck()
  await dialog.locator(`[data-agent-profile-role="${role.id}"]`).check()
  await dialog.locator('[data-agent-profile-duties]').fill('Creation profile is atomic')
  await page.screenshot({ path: join(directory, 'create-agent-project-role.png') })
  await dialog.locator('[data-create-agent-submit]').click()
  await dialog.waitFor({ state: 'hidden' })

  const observed = await page.evaluate(
    async ({ roleId, projectId }) => {
      const before = await window.api.managedAgents.getDirectory()
      const agents = await window.api.managedAgents.list()
      const created = agents.find((entry) => entry.displayName === 'ORG1 isolated creator')
      const profile = before.profiles.find((entry) => entry.agentId === created?.id)
      if (
        !created ||
        created.codexSandboxMode !== 'read-only' ||
        profile?.assignments[0]?.projectId !== projectId ||
        profile.assignments[0]?.roleIds[0] !== roleId ||
        created.tabId !== null
      ) {
        throw new Error('Creation lost profile or opened a provider')
      }
      const negativeCases = []
      for (const { label, assignments } of [
        {
          label: 'workspace_not_project',
          assignments: [{ projectId: created.workspaceId, roleIds: [], responsibilities: '' }]
        },
        {
          label: 'unknown_role',
          assignments: [{ projectId, roleIds: ['unknown-role'], responsibilities: '' }]
        },
        {
          label: 'duplicate_project',
          assignments: [
            { projectId, roleIds: [], responsibilities: '' },
            { projectId, roleIds: [], responsibilities: '' }
          ]
        }
      ]) {
        try {
          await window.api.managedAgents.saveProfile({
            agentId: created.id,
            expectedRevision: profile.revision,
            assignments
          })
          throw new Error(`Unexpected acceptance: ${label}`)
        } catch (error) {
          if (String(error).includes('Unexpected acceptance')) {
            throw error
          }
          negativeCases.push({ label, error: String(error), rejected: true })
        }
      }
      try {
        await window.api.managedAgents.saveProfile({
          agentId: created.id,
          expectedRevision: profile.revision,
          assignments: profile.assignments,
          permissions: ['publish']
        })
        throw new Error('Unexpected permission field acceptance')
      } catch (error) {
        if (String(error).includes('Unexpected permission')) {
          throw error
        }
        negativeCases.push({
          label: 'no_implicit_permission_field',
          error: String(error),
          rejected: true
        })
      }
      const beforeDefinition = { ...before }
      const afterDefinition = { ...(await window.api.managedAgents.getDirectory()) }
      delete beforeDefinition.access
      delete afterDefinition.access
      if (JSON.stringify(afterDefinition) !== JSON.stringify(beforeDefinition)) {
        throw new Error('Negative cases mutated profile')
      }
      return { snapshot: before, agents, createdAgentId: created.id, negativeCases }
    },
    { roleId: role.id, projectId: profileAcceptanceProject.id }
  )
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${observed.createdAgentId}"]`).click()
  await page.setViewportSize({ width: 900, height: 700 })
  await page.locator('[data-agent-profile-project]').waitFor({ state: 'visible' })
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  )
  if (overflow) {
    throw new Error('Profile UI overflows narrow viewport')
  }
  await page.screenshot({ path: join(directory, 'profile-narrow.png') })
  return {
    ...observed,
    roleId: role.id,
    revisionConflictPreservedInput: true,
    testedStaleRevision: external.revision,
    providerTurnsRun: 0
  }
}

export async function verifyManagedAgentProfileRestart(page, before) {
  const after = await page.evaluate(async () => ({
    snapshot: await window.api.managedAgents.getDirectory(),
    agents: await window.api.managedAgents.list()
  }))
  if (
    JSON.stringify(profileDirectoryDefinition(after.snapshot)) !==
      JSON.stringify(profileDirectoryDefinition(before.snapshot)) ||
    JSON.stringify(after.agents) !== JSON.stringify(before.agents)
  ) {
    throw new Error('Identity/project/role profile did not survive full app restart')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${before.createdAgentId}"]`).click()
  await page.locator('[data-agent-configured-codex-policy]').waitFor({ state: 'visible' })
  await page.locator(`[data-agent-profile-role="${before.roleId}"]`).waitFor({ state: 'visible' })
  if (
    (await page.locator('[data-agent-profile-project]').inputValue()) !==
      profileAcceptanceProject.id ||
    !(await page.locator(`[data-agent-profile-role="${before.roleId}"]`).isChecked())
  ) {
    throw new Error('Restarted renderer did not restore assignment')
  }
  return { ...before, fullAppRestartPersisted: true, nativeIdentityAndBindingUnchanged: true }
}
