import { join } from 'node:path'
import {
  org3ProjectId,
  org3CodexId,
  org3GrokId,
  readOrganizationState,
  moveOrganizationAgent,
  addOrganizationRelation
} from './organization-editing-ui-state.mjs'

export async function verifyOrganizationEditingNegatives(page, directory) {
  const profile = page.locator('[data-agent-profile-editor]')
  await profile.getByRole('button', { name: /^(移除归属|Remove membership)$/ }).click()
  const beforeRemoval = await readOrganizationState(page)
  await profile.locator('[data-agent-profile-save]').click()
  await profile.getByRole('alert').waitFor({ state: 'visible' })
  if (JSON.stringify(await readOrganizationState(page)) !== JSON.stringify(beforeRemoval)) {
    throw new Error('Active relationship allowed silent membership removal')
  }
  await profile.getByRole('button', { name: /^(载入最新档案|Reload latest)/ }).click()
  await profile.locator('[data-agent-profile-project]').waitFor({ state: 'visible' })
  await page
    .locator('[data-organization-selected-agent]')
    .getByRole('button', { name: /^(关闭档案|Close profile)$/ })
    .click()
  await page.locator('[data-organization-edit-relations]').click()
  const dialog = page.locator('[data-organization-relations-dialog]')
  await addOrganizationRelation(page, org3GrokId, org3CodexId, 'reports-to')
  await dialog.getByRole('alert').waitFor({ state: 'visible' })
  if ((await dialog.locator('[data-organization-relation-row]').count()) !== 1) {
    throw new Error('Reporting cycle became a draft edge')
  }
  await addOrganizationRelation(page, org3GrokId, org3GrokId, 'reports-to')
  await dialog.getByRole('alert').waitFor({ state: 'visible' })
  await addOrganizationRelation(page, org3CodexId, org3GrokId, 'collaborates-with')
  if ((await dialog.locator('[data-organization-relation-row]').count()) !== 2) {
    throw new Error('Valid collaboration was not available alongside reporting')
  }
  await page.setViewportSize({ width: 900, height: 700 })
  const narrowBounds = await dialog.boundingBox()
  if (
    !narrowBounds ||
    narrowBounds.x < 0 ||
    narrowBounds.y < 0 ||
    narrowBounds.x + narrowBounds.width > 900 ||
    narrowBounds.y + narrowBounds.height > 700
  ) {
    throw new Error('Relationship editor exceeded narrow viewport')
  }
  await dialog.locator('[data-organization-relations-preview]').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, 'org3-narrow-relationship-editor.png') })
  await dialog.locator('[data-organization-relations-preview]').click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.locator('[data-organization-save]').click()
  await page.waitForFunction(
    (projectId) =>
      window.api.managedAgents
        .getDirectory()
        .then(
          (snapshot) =>
            snapshot.organizationViews?.find((view) => view.projectId === projectId)?.relations
              .length === 2
        ),
    org3ProjectId
  )
  const beforeConflict = await readOrganizationState(page)
  await page.screenshot({ path: join(directory, 'org3-active-reporting-and-collaboration.png') })
  await page.locator('[data-organization-edit-layout]').click()
  await moveOrganizationAgent(page, org3GrokId, 110, -40)
  const concurrentRoleId = await page.evaluate(async () => {
    const snapshot = await window.api.managedAgents.getDirectory()
    const role = snapshot.roles[0]
    await window.api.managedAgents.saveRole({
      ...role,
      expectedRevision: snapshot.revision,
      responsibilities: 'ORG3 independent concurrent edit'
    })
    return role.id
  })
  await page.locator('[data-organization-save]').click()
  await page
    .locator('[data-organization-workspace]')
    .getByRole('alert')
    .waitFor({ state: 'visible' })
  const conflict = await readOrganizationState(page)
  if (
    JSON.stringify(conflict.snapshot.organizationViews) !==
    JSON.stringify(beforeConflict.snapshot.organizationViews)
  ) {
    throw new Error('Stale layout overwrote newer data')
  }
  if ((await page.locator('[data-organization-drag-handle]').count()) !== 2) {
    throw new Error('Conflict discarded editable layout draft')
  }
  await page.screenshot({ path: join(directory, 'org3-concurrent-conflict-preserved.png') })
  await page.locator('[data-organization-reload]').click()
  await moveOrganizationAgent(page, org3GrokId, 120, -30)
  await page.locator('[data-organization-save]').click()
  await page.locator('[data-organization-edit-relations]').waitFor({ state: 'visible' })
  await page.locator('[data-organization-edit-relations]').click()
  const retirementDialog = page.locator('[data-organization-relations-dialog]')
  await retirementDialog
    .locator('[data-organization-relation-row]')
    .first()
    .waitFor({ state: 'visible' })
  for (const row of await retirementDialog.locator('[data-organization-relation-row]').all()) {
    await row.locator('[data-organization-relation-toggle]').click()
  }
  await retirementDialog.locator('[data-organization-relations-preview]').click()
  await page.locator('[data-organization-save]').click()
  await page.waitForFunction(
    (projectId) =>
      window.api.managedAgents
        .getDirectory()
        .then((snapshot) =>
          snapshot.organizationViews
            ?.find((view) => view.projectId === projectId)
            ?.relations.every((relation) => !relation.active)
        ),
    org3ProjectId
  )
  await page.locator(`[data-organization-agent="${org3CodexId}"] button`).click()
  await page.locator('[data-agent-profile-project]').selectOption('')
  await page.locator('[data-agent-profile-save]').click()
  await page.waitForFunction(
    (agentId) =>
      window.api.managedAgents
        .getDirectory()
        .then(
          (snapshot) =>
            snapshot.profiles.find((entry) => entry.agentId === agentId)?.assignments[0]
              ?.projectId === null
        ),
    org3CodexId
  )
  await page
    .locator('[data-organization-selected-agent]')
    .getByRole('button', { name: /^(关闭档案|Close profile)$/ })
    .click()
  await page.locator('[data-organization-edit-layout]').click()
  await moveOrganizationAgent(page, org3GrokId, 60, -20)
  await page.locator('[data-organization-save]').click()
  await page.locator('[data-organization-edit-layout]').waitFor({ state: 'visible' })
  const final = await readOrganizationState(page)
  const relations = final.snapshot.organizationViews.find(
    (view) => view.projectId === org3ProjectId
  ).relations
  if (
    relations.length !== 2 ||
    relations.some((relation) => relation.active) ||
    final.snapshot.roles.find((role) => role.id === concurrentRoleId)?.responsibilities !==
      'ORG3 independent concurrent edit'
  ) {
    throw new Error('Retired history/concurrent role edit was lost')
  }
  return {
    cycleAndSelfRejected: true,
    activeMembershipRemovalRejected: true,
    collaborationIndependentOfReporting: true,
    conflictPreservedDraft: true,
    explicitReloadThenSave: true,
    inactiveHistoryRetained: true,
    membershipMoveAfterReferenceRelease: true,
    formerMemberLayoutCleanup: true,
    narrowRelationshipEditor: true
  }
}
