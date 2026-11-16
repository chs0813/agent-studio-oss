import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('reads and filters the original 114 skill documents in the workshop', async ({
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
  await expect(frame.locator('#skill-count')).toHaveText('50 / 114')
  await frame.locator('#skill-more').click()
  await expect(frame.locator('#skill-count')).toHaveText('100 / 114')
  await frame.locator('#skill-more').click()
  await expect(frame.locator('#skill-count')).toHaveText('114 / 114')
  await expect(frame.locator('#skill-more')).toBeHidden()
  await frame.locator('#skill-query').fill('text-polisher')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('text-polisher')
  await expect(frame.locator('#skill-list')).toHaveValue('text-polisher')
  await expect(frame.locator('#skill-description')).toContainText('七轮')
  await expect(frame.locator('#skill-content')).toContainText('两刀流打磨')
  await expect(frame.locator('#skill-task')).toBeVisible()
  await frame.locator('#skill-input').fill('课程每周二20:00开课，售价299元。')
  await frame.locator('#skill-prepare').click()
  await expect(frame.locator('#skill-status')).toContainText('Select a role Agent first')
  await expect(frame.locator('#skill-input')).toHaveValue('课程每周二20:00开课，售价299元。')
  await orcaPage.screenshot({ path: testInfo.outputPath('easel-skill-catalogue.png') })
  await frame.locator('#skill-layer').selectOption('publish')
  await frame.locator('#skill-query').fill('missing-skill-999')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-count')).toHaveText('0 / 0')
  await expect(frame.locator('#skill-content')).toBeEmpty()
  await expect(frame.locator('#skill-task')).toBeHidden()
})
