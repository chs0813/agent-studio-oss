import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('counts and validates real copy with the original text module in the hidden workshop', async ({
  orcaPage,
  electronApp
}, testInfo) => {
  await orcaPage.waitForFunction(() => {
    const state = window.__store?.getState()
    return state?.workspaceSessionReady === true && state.allWorktrees().length > 0
  })
  await orcaPage.evaluate(async () => {
    const state = window.__store?.getState()
    const workspace = state?.allWorktrees()[0]
    if (!state || !workspace) {
      throw new Error('Seeded test workspace unavailable')
    }
    state.setActiveWorktree(workspace.id)
    await window.api.session.patch({ activeWorktreeId: workspace.id })
  })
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
      throw new Error('Bundled Easel unavailable')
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
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  for (const skill of ['text-condenser', 'post-formatter']) {
    await frame.locator('#skill-query').fill(skill)
    await frame.locator('#skill-refresh').click()
    await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
    await frame.locator('#skill-list').selectOption(skill)
    await expect(frame.locator('#skill-list')).toHaveValue(skill)
    await expect(frame.locator('#skill-task')).toBeVisible()
  }
  await frame.locator('#text-draft').fill('你好 Agent 123！\n末行')
  await frame.locator('#text-measure').click()
  await expect(frame.locator('#text-count')).toHaveText('7')
  await expect(frame.locator('#text-cjk')).toHaveText('4')
  await expect(frame.locator('#text-lines')).toHaveText('2')
  await frame.locator('#text-target').fill('10')
  await expect(frame.locator('#text-result')).toBeHidden()
  await frame.locator('#text-validate').click()
  await expect(frame.locator('#text-advice')).toContainText('少了')
  await frame.locator('#text-target').fill('7')
  await frame.locator('#text-validate').click()
  await expect(frame.locator('#text-advice')).toContainText('达标')
  await frame.locator('#text-metric').selectOption('cjk_chars')
  await frame.locator('#text-target').fill('4')
  await frame.locator('#text-validate').click()
  await expect(frame.locator('#text-advice')).toContainText('达标')
  await frame.locator('#text-input-mode').selectOption('file')
  await frame.locator('#text-path').fill('README.md')
  await frame.locator('#text-measure').click()
  await expect(frame.locator('#text-characters')).toHaveText(/^[1-9]\d*$/)
  await frame.locator('#text-path').fill('missing.txt')
  await frame.locator('#text-measure').click()
  await expect(frame.locator('#text-status')).toHaveAttribute('role', 'alert')
  await expect(frame.locator('#text-result')).toBeHidden()
  await frame.locator('#text-input-mode').selectOption('text')
  await frame.locator('#text-draft').fill('')
  await frame.locator('#text-target').fill('0')
  await frame.locator('#text-validate').click()
  await expect(frame.locator('#text-advice')).toContainText('达标')
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
  await orcaPage.screenshot({ path: testInfo.outputPath('easel-text.png') })
})
