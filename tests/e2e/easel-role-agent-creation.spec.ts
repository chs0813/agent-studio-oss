import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('creates Easel role Agents with OpenClaw or another system through the existing registry', async ({
  orcaPage
}, testInfo) => {
  await orcaPage.evaluate(async () => {
    const settings = await window.api.settings.set({ uiLanguage: 'en', pluginSystemEnabled: true })
    window.__store?.setState({ settings })
  })
  await expect
    .poll(() =>
      orcaPage.evaluate(
        async () =>
          (await window.api.plugins.list()).find(
            (entry) => entry.pluginKey === 'agent-studio.easel'
          )?.status
      )
    )
    .toBe('pending')
  await orcaPage.evaluate(async () => {
    const plugin = (await window.api.plugins.list()).find(
      (entry) => entry.pluginKey === 'agent-studio.easel'
    )
    if (!plugin?.consentFingerprint) {
      throw new Error('Easel plugin is unavailable')
    }
    await window.api.plugins.consent({
      pluginKey: plugin.pluginKey,
      reviewedFingerprint: plugin.consentFingerprint,
      decision: 'approve'
    })
    window.__store?.getState().openProjectExtension('super-factory')
  })
  await orcaPage
    .getByRole('article')
    .filter({ has: orcaPage.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  const createdIds: string[] = []
  for (const system of ['openclaw', 'codex']) {
    const name = `Easel ${system} editor`
    const duties = `Prepare ${system} content from the selected assets.`
    await orcaPage.locator('[data-workshop-create-agent]').click()
    const dialog = orcaPage.locator('[data-create-managed-agent-dialog]')
    const systems = dialog.locator('[data-create-agent-system]')
    expect(
      await systems
        .locator('option')
        .evaluateAll((options) => options.map((entry) => entry.getAttribute('value')))
    ).toEqual(expect.arrayContaining(['claude', 'codex', 'grok', 'hermes', 'openclaw']))
    await systems.selectOption(system)
    await dialog.locator('[data-create-agent-name]').fill(name)
    await dialog.locator('[data-create-agent-open-immediately]').uncheck()
    await dialog.locator('[data-agent-profile-duties]').first().fill(duties)
    const templates = dialog.locator('[data-agent-role-template]')
    await expect(templates).toBeEnabled()
    const template = await templates
      .locator('option')
      .evaluateAll((options) =>
        options
          .map((entry) => entry.getAttribute('value'))
          .find((value) => value?.startsWith('studio.project-coordinator@'))
      )
    if (!template) {
      throw new Error('Existing role template is unavailable')
    }
    await templates.selectOption(template)
    await dialog
      .locator('[data-agent-template-customization]')
      .fill('Write clear, factual content.')
    await dialog.locator('[data-create-agent-submit]').click()
    await expect(dialog).toBeHidden()
    const saved = await orcaPage.evaluate(async (displayName) => {
      const instance = (await window.api.managedAgents.list()).find(
        (agent) => agent.displayName === displayName
      )
      const directory = await window.api.managedAgents.getDirectory()
      return {
        instance,
        profile: directory.profiles.find((profile) => profile.agentId === instance?.id),
        workspaceId: window.__store?.getState().activeWorktreeId
      }
    }, name)
    expect(saved.instance?.system).toBe(system)
    expect(saved.instance?.workspaceId).toBe(saved.workspaceId)
    expect(saved.profile?.assignments[0].responsibilities).toBe(duties)
    expect(saved.profile?.roleTemplate?.templateId).toBe('studio.project-coordinator')
    expect(saved.profile?.templateCustomization).toBe('Write clear, factual content.')
    if (!saved.instance) {
      throw new Error('Created role identity is missing')
    }
    createdIds.push(saved.instance.id)
    await expect(orcaPage.locator('[data-workshop-agent-selection]')).toHaveValue(saved.instance.id)
  }
  expect(new Set(createdIds).size).toBe(2)
  await orcaPage.screenshot({ path: testInfo.outputPath('easel-role-agents.png') })
})
