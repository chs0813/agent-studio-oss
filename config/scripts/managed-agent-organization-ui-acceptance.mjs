import { join } from 'node:path'
import {
  profileAcceptanceProject,
  profileDirectoryDefinition
} from './managed-agent-profile-ui-acceptance.mjs'

const secondProject = {
  ...profileAcceptanceProject,
  id: 'org2-second-project',
  displayName: 'ORG2 Media Project'
}
const codexId = 'installed-codex-ui-seed'
const grokId = 'installed-grok-ui-seed'
const graphButton = '[data-organization-view="graph"]'
const listButton = '[data-organization-view="list"]'

export function organizationProjectFixtures(directory, includeSecond) {
  const projects = includeSecond
    ? [profileAcceptanceProject, secondProject]
    : [profileAcceptanceProject]
  return {
    projects,
    projectHostSetups: projects.map((project, index) => ({
      id: `org-project-host-${index}`,
      projectId: project.id,
      hostId: 'local',
      repoId: `org-project-repo-${index}`,
      path: join(directory, `business-project-${index}`),
      displayName: project.displayName,
      setupState: 'not-set-up',
      setupMethod: 'imported-existing-folder',
      createdAt: 1,
      updatedAt: 1
    }))
  }
}

async function directoryState(page) {
  const state = await page.evaluate(async () => ({
    snapshot: await window.api.managedAgents.getDirectory(),
    agents: await window.api.managedAgents.list()
  }))
  return { ...state, snapshot: profileDirectoryDefinition(state.snapshot) }
}

async function assertIds(page, selector, expected) {
  await page.waitForFunction(
    ({ selector, expected }) => {
      const actual = [...document.querySelectorAll(selector)]
        .map(
          (node) =>
            node.getAttribute('data-directory-agent') ??
            node.getAttribute('data-organization-agent')
        )
        .sort()
      return JSON.stringify(actual) === JSON.stringify([...expected].sort())
    },
    { selector, expected }
  )
}

export async function verifyOrganizationUi(page, directory) {
  const before = await directoryState(page)
  await page.evaluate(
    async ({ codexId, projectIds }) => {
      const snapshot = await window.api.managedAgents.getDirectory()
      const profile = snapshot.profiles.find((entry) => entry.agentId === codexId)
      await window.api.managedAgents.saveProfile({
        agentId: codexId,
        expectedRevision: profile?.revision ?? 0,
        assignments: projectIds.map((projectId, index) => ({
          projectId,
          roleIds: [index === 0 ? 'studio-role-executor' : 'studio-role-reviewer'],
          responsibilities: index === 0 ? 'ORG2 build interfaces' : 'ORG2 verify media'
        }))
      })
    },
    { codexId, projectIds: [profileAcceptanceProject.id, secondProject.id] }
  )
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('[data-project-extension="agent-directory"]').click()
  const filter = page.locator('[data-organization-project-filter]')
  const search = page.locator('[data-agent-directory] input').first()
  await assertIds(page, '[data-directory-agent]', [codexId, grokId])
  await filter.selectOption(`project:${profileAcceptanceProject.id}`)
  await assertIds(page, '[data-directory-agent]', [codexId])
  await page.locator(graphButton).click()
  await assertIds(page, '[data-organization-agent]', [codexId])
  await filter.selectOption('unassigned')
  await assertIds(page, '[data-organization-agent]', [grokId])
  await filter.selectOption('all')
  await assertIds(page, '[data-organization-agent]', [codexId, codexId, grokId])
  const unknownStatuses = await page
    .locator('[data-organization-agent] [data-directory-agent-status="unknown"]')
    .count()
  if (unknownStatuses !== 3) {
    throw new Error('Fixture Agents incorrectly claimed observed runtime state')
  }
  await page.screenshot({ path: join(directory, 'organization-graph-wide.png') })
  const card = page.locator(
    `[data-organization-agent="${codexId}"][data-organization-scope="${secondProject.id}"] button`
  )
  await card.click()
  const selected = page.locator(`[data-organization-selected-agent="${codexId}"]`)
  await selected.waitFor({ state: 'visible' })
  const duties = selected.locator('[data-agent-profile-duties]').first()
  await duties.fill('ORG2 draft survives filter and view')
  await page.locator(listButton).click()
  if ((await duties.inputValue()) !== 'ORG2 draft survives filter and view') {
    throw new Error('Graph-to-list lost draft')
  }
  await filter.selectOption('unassigned')
  await assertIds(page, '[data-directory-agent]', [grokId])
  if ((await duties.inputValue()) !== 'ORG2 draft survives filter and view') {
    throw new Error('Filter silently discarded draft')
  }
  await filter.selectOption('all')
  await page.locator(graphButton).click()
  await selected.locator('[data-agent-profile-save]').click()
  await page.waitForFunction(
    (id) =>
      window.api.managedAgents
        .getDirectory()
        .then(
          (snapshot) =>
            snapshot.profiles.find((entry) => entry.agentId === id)?.assignments[0]
              ?.responsibilities === 'ORG2 draft survives filter and view'
        ),
    codexId
  )
  await search.fill('ORG2 draft survives')
  await assertIds(page, '[data-organization-agent]', [codexId, codexId])
  await search.fill('')
  await filter.selectOption(`project:${secondProject.id}`)
  await assertIds(page, '[data-organization-agent]', [codexId])
  await search.fill('ORG2 draft survives')
  await assertIds(page, '[data-organization-agent]', [])
  await search.fill('')
  await filter.selectOption('all')
  await selected.getByRole('button', { name: /^(关闭档案|Close profile)$/ }).click()
  await page.locator('[data-organization-agent]').first().waitFor({ state: 'visible' })
  const graphBefore = await page
    .locator('.react-flow__node')
    .evaluateAll((nodes) =>
      nodes
        .map((node) => ({ id: node.getAttribute('data-id'), transform: node.style.transform }))
        .sort((a, b) => a.id.localeCompare(b.id))
    )
  const root = page.locator('[data-organization-project]').first()
  const box = await root.boundingBox()
  if (!box) {
    throw new Error('Project header was not rendered')
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 80, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.press('Delete')
  const graphAfter = await page
    .locator('.react-flow__node')
    .evaluateAll((nodes) =>
      nodes
        .map((node) => ({ id: node.getAttribute('data-id'), transform: node.style.transform }))
        .sort((a, b) => a.id.localeCompare(b.id))
    )
  if (JSON.stringify(graphBefore) !== JSON.stringify(graphAfter)) {
    throw new Error('Read-only graph nodes moved or were deleted')
  }
  if (await page.locator('.react-flow__node.draggable,.react-flow__handle.connectable').count()) {
    throw new Error('Graph exposes editable nodes/handles')
  }
  const durable = await directoryState(page)
  if (JSON.stringify(before.agents) !== JSON.stringify(durable.agents)) {
    throw new Error('Organization changed native Agent identity or binding')
  }
  await page.setViewportSize({ width: 900, height: 700 })
  await page.locator(`[data-organization-agent="${grokId}"] button`).click()
  await page.locator(`[data-organization-selected-agent="${grokId}"]`).waitFor({ state: 'visible' })
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    throw new Error('Organization profile overflows narrow viewport')
  }
  await page.screenshot({ path: join(directory, 'organization-graph-profile-narrow.png') })
  await page.locator('[data-agent-profile-duties]').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'organization-profile-fields-narrow.png') })
  await page
    .locator('[data-organization-selected-agent]')
    .getByRole('button', { name: /^(关闭档案|Close profile)$/ })
    .click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.screenshot({ path: join(directory, 'organization-graph-after-save.png') })
  const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await page.evaluate(async () => {
    // Match native theme class resolution without changing persisted settings.
    document.documentElement.classList.add('dark', 'theme-transition-disabled')
    document.documentElement.classList.remove('light')
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await page.screenshot({ path: join(directory, 'organization-graph-dark.png') })
  if (!wasDark) {
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark')
      document.documentElement.classList.add('light')
    })
  }
  await page.evaluate(() => document.documentElement.classList.remove('theme-transition-disabled'))
  if (JSON.stringify(await directoryState(page)) !== JSON.stringify(durable)) {
    throw new Error('Read-only navigation mutated durable governance')
  }
  return {
    ...durable,
    projectFilterAndUnassigned: true,
    multiProjectSameIdentity: true,
    graphCardOpenedProfile: true,
    draftPreservedAcrossViewAndFilter: true,
    acknowledgedSaveRefreshedProjection: true,
    projectScopedSearch: true,
    unknownStatusNotGuessed: true,
    nodeDragAndDeleteRejected: true,
    nativeIdentityUnchanged: true,
    readonlyNavigationDidNotWrite: true,
    narrowViewportNoOverflow: true,
    providerTurnsRun: 0
  }
}

export async function verifyOrganizationRestart(page, before, directory) {
  const after = await directoryState(page)
  if (
    JSON.stringify(after.snapshot) !== JSON.stringify(before.snapshot) ||
    JSON.stringify(after.agents) !== JSON.stringify(before.agents)
  ) {
    throw new Error('Organization directory did not survive full app restart')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page
    .locator('[data-organization-project-filter]')
    .selectOption(`project:${secondProject.id}`)
  await page.locator(graphButton).click()
  await assertIds(page, '[data-organization-agent]', [codexId])
  await page.locator(`[data-organization-agent="${codexId}"] button`).click()
  if (
    (await page.locator('[data-agent-profile-duties]').first().inputValue()) !==
    'ORG2 draft survives filter and view'
  ) {
    throw new Error('Saved shared profile was not restored')
  }
  await page.screenshot({ path: join(directory, 'organization-graph-restarted.png') })
  return { ...before, restartPersisted: true }
}
