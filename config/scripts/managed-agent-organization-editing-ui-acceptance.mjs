import { join } from 'node:path'
import {
  org3ProjectId,
  org3CodexId,
  org3GrokId,
  readOrganizationState,
  moveOrganizationAgent,
  addOrganizationRelation
} from './organization-editing-ui-state.mjs'
import { verifyOrganizationEditingNegatives } from './organization-editing-ui-negatives.mjs'

export async function verifyOrganizationEditingUi(page, directory) {
  const initial = await readOrganizationState(page)
  await page.evaluate(
    async ({ projectId, ids }) => {
      for (const agentId of ids) {
        await window.api.managedAgents.saveProfile({
          agentId,
          expectedRevision: 0,
          assignments: [
            {
              projectId,
              roleIds: ['studio-role-executor'],
              responsibilities: 'ORG3 isolated member'
            }
          ]
        })
      }
    },
    { projectId: org3ProjectId, ids: [org3CodexId, org3GrokId] }
  )
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator('[data-organization-project-filter]').selectOption(`project:${org3ProjectId}`)
  await page.locator('[data-organization-view="graph"]').click()
  const before = await readOrganizationState(page)
  await page.locator('[data-organization-edit-layout]').click()
  if (
    !(await page.locator('[data-organization-project-filter]').isDisabled()) ||
    !(await page.locator('[data-organization-view="list"]').isDisabled())
  ) {
    throw new Error('Editing permits silent scope/view draft loss')
  }
  const moved = await moveOrganizationAgent(page, org3CodexId, 160, -30)
  if (JSON.stringify(await readOrganizationState(page)) !== JSON.stringify(before)) {
    throw new Error('Dragging wrote without Save')
  }
  await page.locator('[data-organization-undo]').click()
  const node = page.locator(`[data-organization-agent="${org3CodexId}"]`).locator('..')
  if ((await node.getAttribute('style')) !== moved.before) {
    throw new Error('Undo did not restore original node position')
  }
  await page.locator('[data-organization-redo]').click()
  if ((await node.getAttribute('style')) !== moved.after) {
    throw new Error('Redo did not restore changed node position')
  }
  await page.locator('[data-organization-cancel]').click()
  if (JSON.stringify(await readOrganizationState(page)) !== JSON.stringify(before)) {
    throw new Error('Cancel persisted layout')
  }
  await page.locator('[data-organization-edit-layout]').click()
  await moveOrganizationAgent(page, org3CodexId, 190, -40)
  await page.screenshot({ path: join(directory, 'org3-layout-draft.png') })
  await page.locator('[data-organization-save]').click()
  await page.waitForFunction(
    (projectId) =>
      window.api.managedAgents
        .getDirectory()
        .then(
          (snapshot) =>
            snapshot.organizationViews?.find((view) => view.projectId === projectId)?.positions
              .length > 0
        ),
    org3ProjectId
  )
  const afterLayout = await readOrganizationState(page)
  await page.locator('[data-organization-edit-relations]').click()
  await addOrganizationRelation(page, org3CodexId, org3GrokId, 'reports-to')
  await page.locator('[data-organization-relation-row]').waitFor({ state: 'visible' })
  await page.screenshot({ path: join(directory, 'org3-reporting-preview-dialog.png') })
  await page.locator('[data-organization-relations-preview]').click()
  if (JSON.stringify(await readOrganizationState(page)) !== JSON.stringify(afterLayout)) {
    throw new Error('Relationship preview wrote without Save')
  }
  await page.locator('[data-organization-undo]').click()
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('.react-flow__edge')].some((node) =>
        node.getAttribute('data-id')?.startsWith('relation:')
      )
  )
  await page.locator('[data-organization-redo]').click()
  await page.locator('[data-organization-save]').click()
  await page.waitForFunction(
    (projectId) =>
      window.api.managedAgents
        .getDirectory()
        .then((snapshot) =>
          snapshot.organizationViews
            ?.find((view) => view.projectId === projectId)
            ?.relations.some((relation) => relation.active && relation.kind === 'reports-to')
        ),
    org3ProjectId
  )
  await page.locator(`[data-organization-agent="${org3CodexId}"] button`).click()
  const profileRelations = page.locator('[data-organization-profile-relations]')
  await profileRelations.locator('[data-profile-relation]').waitFor({ state: 'visible' })
  await profileRelations.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'org3-shared-profile-relationships.png') })
  const negatives = await verifyOrganizationEditingNegatives(page, directory)
  const final = await readOrganizationState(page)
  if (JSON.stringify(initial.agents) !== JSON.stringify(final.agents)) {
    throw new Error('Organization modified native identity or provider binding')
  }
  await page.screenshot({ path: join(directory, 'org3-final-project-layout.png') })
  return {
    ...final,
    ...negatives,
    editableLayout: true,
    draftUndoRedoCancel: true,
    explicitRelationshipPreview: true,
    sharedProfileRelations: true,
    identityUnchanged: true,
    providerTurnsRun: 0
  }
}

export async function verifyOrganizationEditingRestart(page, before, directory) {
  const after = await readOrganizationState(page)
  if (
    JSON.stringify(after) !== JSON.stringify({ snapshot: before.snapshot, agents: before.agents })
  ) {
    throw new Error('Organization layouts/relationships/history did not survive restart')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator('[data-organization-project-filter]').selectOption(`project:${org3ProjectId}`)
  await page.locator('[data-organization-view="graph"]').click()
  await page
    .locator(`[data-organization-agent="${org3GrokId}"] button`)
    .waitFor({ state: 'visible' })
  if (await page.locator(`[data-organization-agent="${org3CodexId}"]`).count()) {
    throw new Error('Moved-out Agent remained in project after restart')
  }
  await page.locator('[data-organization-project-filter]').selectOption('unassigned')
  await page.locator(`[data-organization-agent="${org3CodexId}"] button`).click()
  await page.locator('[data-agent-profile-project]').waitFor({ state: 'visible' })
  if ((await page.locator('[data-agent-profile-project]').inputValue()) !== '') {
    throw new Error('Moved membership did not survive restart')
  }
  await page.screenshot({ path: join(directory, 'org3-restarted-unassigned-profile.png') })
  return { ...before, restartPersisted: true }
}
