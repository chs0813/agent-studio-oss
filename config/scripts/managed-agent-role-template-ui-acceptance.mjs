import { join } from 'node:path'
import { profileDirectoryDefinition } from './managed-agent-profile-ui-acceptance.mjs'
import {
  verifyRoleTemplateSubscriptionTurn,
  verifyRoleTemplateGrokTurn,
  verifyRoleTemplateClaudeTurn,
  verifyRoleTemplateHermesTurn,
  verifyRoleTemplateOpenClawTurn
} from './managed-agent-role-template-live-acceptance.mjs'

const engineering = 'studio.engineering-implementer'

async function state(page) {
  const current = await page.evaluate(async () => ({
    snapshot: await window.api.managedAgents.getDirectory(),
    agents: await window.api.managedAgents.list()
  }))
  return { ...current, snapshot: profileDirectoryDefinition(current.snapshot) }
}

export async function verifyManagedAgentRoleTemplateUi(
  page,
  directory,
  live = false,
  system = 'codex'
) {
  if (!['codex', 'grok', 'claude', 'hermes', 'openclaw'].includes(system)) {
    throw new Error('Unknown template acceptance system')
  }
  const prefix = system === 'codex' ? 'org4' : `org5-${system}`
  const name =
    system === 'codex' ? 'ORG4 isolated template Agent' : `${prefix} isolated template Agent`
  const customization = `${prefix.toUpperCase()}-INSTANCE-ONLY-DELTA: answer verification_token as ${prefix.toUpperCase()}-CONTEXT-RECEIVED`
  await page.locator('[data-project-extension="agent-chats"]').click()
  await page.locator('[data-create-managed-agent]').click()
  const dialog = page.locator('[data-create-managed-agent-dialog]')
  await dialog.locator(`[data-create-agent-system-option="${system}"]`).click()
  await dialog.locator('[data-create-agent-name]').fill(name)
  await dialog.locator('[data-create-agent-open-immediately]').uncheck()
  await dialog.locator(`[data-agent-role-option="${`${engineering}@1.1.0`}"]`).click()
  await dialog.locator('[data-agent-template-customization]').fill(customization)
  const preview = dialog.locator('[data-agent-role-preview]')
  await preview.waitFor({ state: 'visible' })
  if (!(await preview.innerText()).includes('d3f71c4bb8922d3eea7576237a870dd59b3cdd52')) {
    throw new Error('Template source revision missing')
  }
  await preview.locator('summary').click()
  if (!(await preview.innerText()).includes('Permission is hereby granted, free of charge')) {
    throw new Error('MIT notice missing')
  }
  await page.screenshot({ path: join(directory, `${prefix}-source-license-preview.png`) })
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await dialog.locator('[data-create-agent-submit]').click()
  await dialog.waitFor({ state: 'hidden' })
  let observed = await state(page)
  const created = observed.agents.find((a) => a.displayName === name)
  const profile = observed.snapshot.profiles.find((p) => p.agentId === created?.id)
  if (
    !created ||
    profile?.roleTemplate?.version !== '1.1.0' ||
    profile.templateCustomization !== customization ||
    created.tabId !== null ||
    created.system !== system
  ) {
    throw new Error('Creation did not atomically preserve template and identity')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${created.id}"]`).click()
  const editor = page.locator('[data-agent-profile-editor]')
  const liveTurn = live
    ? system === 'grok'
      ? await verifyRoleTemplateGrokTurn(page, created.id, directory)
      : system === 'claude'
        ? await verifyRoleTemplateClaudeTurn(page, created.id, directory)
        : system === 'hermes'
          ? await verifyRoleTemplateHermesTurn(page, created.id, directory)
          : system === 'openclaw'
            ? await verifyRoleTemplateOpenClawTurn(page, created.id, directory)
            : await verifyRoleTemplateSubscriptionTurn(page, created.id, directory)
    : null
  if (liveTurn) {
    await editor.getByRole('button', { name: /^(载入最新档案|Reload latest)/ }).click()
    await editor
      .locator('[data-agent-role-template-application]')
      .getByText(`v${liveTurn.application.version}`, { exact: false })
      .waitFor({ state: 'visible' })
    await page.screenshot({ path: join(directory, `${prefix}-native-context-record.png`) })
  }
  // Clearing the role keeps the Agent's own notes for when a role is chosen again.
  await editor.locator('[data-agent-role-option=""]').click()
  await editor.locator('[data-agent-profile-save]').click()
  await editor.getByRole('status').waitFor({ state: 'visible' })
  observed = await state(page)
  const rollback = observed.snapshot.profiles.find((p) => p.agentId === created.id)
  if (rollback.roleTemplate !== null || rollback.templateCustomization !== customization) {
    throw new Error('Rollback lost customization')
  }
  await editor.locator(`[data-agent-role-option="${`${engineering}@1.1.0`}"]`).click()
  await editor.locator('[data-agent-profile-save]').click()
  await page.waitForFunction(
    (id) =>
      window.api.managedAgents
        .getDirectory()
        .then((s) => s.profiles.find((p) => p.agentId === id)?.roleTemplate?.version === '1.1.0'),
    created.id
  )
  await page.screenshot({ path: join(directory, `${prefix}-template-and-customization-saved.png`) })
  const negativeCases = await page.evaluate(async (agentId) => {
    const before = { ...(await window.api.managedAgents.getDirectory()) }
    delete before.access
    const profile = before.profiles.find((p) => p.agentId === agentId)
    const results = []
    for (const [label, id, template, extra] of [
      ['changed_hash', agentId, { ...profile.roleTemplate, contentHash: '0'.repeat(64) }, {}],
      ['unknown_version', agentId, { ...profile.roleTemplate, version: 'missing' }, {}],
      ['forged_application', agentId, profile.roleTemplate, { templateApplications: [] }],
      ['implicit_permission', agentId, profile.roleTemplate, { permissions: ['publish'] }]
    ]) {
      const target = before.profiles.find((p) => p.agentId === id)
      try {
        await window.api.managedAgents.saveProfile({
          agentId: id,
          expectedRevision: target?.revision ?? 0,
          assignments: target?.assignments ?? [],
          roleTemplate: template,
          ...extra
        })
        throw new Error(`Unexpected acceptance: ${label}`)
      } catch (error) {
        if (String(error).includes('Unexpected acceptance')) {
          throw error
        }
        results.push({ label, rejected: true, error: String(error) })
      }
    }
    const after = { ...(await window.api.managedAgents.getDirectory()) }
    delete after.access
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      throw new Error('Rejected template writes mutated state')
    }
    return results
  }, created.id)
  await page.setViewportSize({ width: 900, height: 700 })
  await editor.locator('[data-agent-role-picker]').scrollIntoViewIfNeeded()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  )
  if (overflow) {
    throw new Error('Template form overflows narrow viewport')
  }
  await page.screenshot({ path: join(directory, `${prefix}-template-narrow.png`) })
  return {
    ...(await state(page)),
    system,
    createdAgentId: created.id,
    negativeCases,
    customization,
    rollbackPreservedCustomization: true,
    unsupportedPreviewOnly:
      'not exercised: all five managed systems support templates; legacy-host gating is unit-tested',
    liveTurn,
    providerTurnsRun: liveTurn ? 1 : 0
  }
}

export async function verifyManagedAgentRoleTemplateRestart(page, before) {
  const after = await state(page)
  if (
    JSON.stringify(after) !== JSON.stringify({ snapshot: before.snapshot, agents: before.agents })
  ) {
    throw new Error('Role template/identity changed during full application restart')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.locator(`[data-directory-agent="${before.createdAgentId}"]`).click()
  const editor = page.locator('[data-agent-profile-editor]')
  if (
    (await editor
      .locator('[data-agent-role-option][aria-selected="true"]')
      .getAttribute('data-agent-role-option')) !== `${engineering}@1.1.0` ||
    (await editor.locator('[data-agent-template-customization]').inputValue()) !==
      before.customization
  ) {
    throw new Error('Restart form does not reflect persisted template')
  }
  return { ...before, restartPersisted: true, restartedFormVerified: true }
}
