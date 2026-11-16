import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const agentId = 'installed-project-owner-ui-seed'
const originalId = 'installed-codex-ui-seed'

async function open(page, id) {
  await page.locator(`[data-directory-agent="${id}"]`).click()
  await page.locator('[data-agent-access]').waitFor({ state: 'visible' })
  return page.locator('[data-agent-access-workspace]')
}

async function read(page) {
  return page.evaluate(async (id) => {
    const directory = await window.api.managedAgents.getDirectory()
    return {
      workspace: directory.access?.agents.find((agent) => agent.agentId === id)?.workspace,
      profile: directory.profiles.find((profile) => profile.agentId === id)
    }
  }, agentId)
}

export async function verifyManagedAgentWorkspaceProjectUi(page, directory) {
  await page
    .locator('[data-agent-workspace-project]')
    .getByText(/^(Not confirmed|无法确认)$/)
    .waitFor()
  const path = join(directory, 'execution-project')
  mkdirSync(path, { recursive: true })
  const fixture = await page.evaluate(
    async ({ path, agentId }) => {
      const existingRepo = (await window.api.repos.list()).find((repo) => repo.path === path)
      const added = existingRepo
        ? { repo: existingRepo }
        : await window.api.repos.add({
            path,
            kind: 'folder',
            displayName:
              'ORG6 execution project · 长名称验收 · 跨系统工作区资源映射与组织岗位归属区分'
          })
      if ('error' in added) {
        throw new Error(added.error)
      }
      const projects = await window.api.projects.list()
      const project = projects.find((entry) => entry.sourceRepoIds.includes(added.repo.id))
      if (!project) {
        throw new Error('Existing project owner was not created for the folder repo')
      }
      const snapshot = await window.api.managedAgents.getDirectory()
      const existingAgent = (await window.api.managedAgents.list()).find(
        (agent) => agent.id === agentId
      )
      if (!existingAgent) {
        await window.api.managedAgents.createWithProfile({
          instance: {
            id: agentId,
            system: 'codex',
            displayName: 'Execution ownership fixture',
            workspaceId: `${added.repo.id}::${added.repo.path}`,
            workspacePath: added.repo.path,
            createdAt: new Date().toISOString(),
            lastOpenedAt: null,
            tabId: null
          },
          assignments: [{ projectId: null, roleIds: [], responsibilities: 'Fixed duties' }],
          expectedRevision: snapshot.revision
        })
      }
      return { project, repo: added.repo }
    },
    { path, agentId }
  )
  await page.reload()
  await page.locator('[data-project-extension="agent-directory"]').click()
  const workspace = await open(page, agentId)
  const label = `${fixture.project.displayName} · ${fixture.project.id}`
  await workspace
    .locator('[data-agent-workspace-project]')
    .getByText(label, { exact: true })
    .waitFor()
  const before = await read(page)
  if (before.workspace?.projectMembership !== 'not-member') {
    throw new Error('Unassigned Agent was presented as a project member')
  }
  await workspace
    .locator('[data-agent-project-membership]')
    .getByText(/Not a project member|不是项目成员/)
    .waitFor()
  await page.evaluate(() => {
    const button = document.querySelector('[data-agent-access-refresh]')
    const observation = { started: false, completed: false }
    window.__org6ProjectRefreshObservation = observation
    const observer = new MutationObserver((records) => {
      observation.started ||= records.some((record) => record.oldValue === null) || button.disabled
      observation.completed = observation.started && !button.disabled
      if (observation.completed) {
        observer.disconnect()
      }
    })
    observer.observe(button, {
      attributes: true,
      attributeFilter: ['disabled'],
      attributeOldValue: true
    })
  })
  await page.locator('[data-agent-access-refresh]').focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.__org6ProjectRefreshObservation.completed)
  await page.evaluate(() => delete window.__org6ProjectRefreshObservation)
  const after = await read(page)
  if (
    JSON.stringify(before) !== JSON.stringify(after) ||
    before.workspace?.project?.id !== fixture.project.id ||
    before.profile?.assignments[0]?.projectId !== null
  ) {
    throw new Error(
      'Project facts were guessed from profile assignments or refresh mutated the profile'
    )
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'execution-project-light-wide.png') })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.setViewportSize({ width: 900, height: 800 })
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'execution-project-dark-narrow.png') })
  if (await workspace.evaluate((element) => element.scrollWidth > element.clientWidth)) {
    throw new Error('Execution project facts overflowed the narrow workspace panel')
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.setViewportSize({ width: 1440, height: 1000 })
  const projectSelector = page.locator('[data-agent-profile-project]').first()
  await projectSelector.selectOption(fixture.project.id)
  await page.locator('[data-agent-profile-save]').click()
  await workspace
    .locator('[data-agent-project-membership]')
    .getByText(/Project member;|项目成员；/)
    .waitFor()
  const joined = await read(page)
  if (joined.workspace?.projectMembership !== 'member') {
    throw new Error('Saved project membership did not reach the actual permission facts')
  }
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'project-membership-joined.png') })
  await projectSelector.selectOption('')
  await page.locator('[data-agent-profile-save]').click()
  await workspace
    .locator('[data-agent-project-membership]')
    .getByText(/Not a project member|不是项目成员/)
    .waitFor()
  const removed = await read(page)
  if (
    removed.workspace?.projectMembership !== 'not-member' ||
    removed.profile?.assignments[0]?.responsibilities !== 'Fixed duties' ||
    JSON.stringify(removed.workspace.project) !== JSON.stringify(before.workspace.project)
  ) {
    throw new Error(
      'Project removal did not change the target gate or modified unrelated identity facts'
    )
  }
  await workspace.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'project-membership-removed.png') })
  await open(page, originalId)
  return {
    agentId,
    fixture,
    before,
    after,
    joined,
    removed,
    membershipChangedThroughExistingUi: true,
    refreshPreservedProfile: true,
    keyboardRefreshObserved: true,
    providerTurnsRun: 0
  }
}

export async function verifyManagedAgentWorkspaceProjectRestart(page, previous) {
  const current = await read(page)
  if (JSON.stringify(current) !== JSON.stringify(previous.removed)) {
    throw new Error('Execution project owner or fixed profile changed after restart')
  }
  const workspace = await open(page, agentId)
  const project = previous.fixture.project
  await workspace
    .locator('[data-agent-workspace-project]')
    .getByText(`${project.displayName} · ${project.id}`, { exact: true })
    .waitFor()
  await open(page, originalId)
  return { ...previous, restartPassed: true }
}
