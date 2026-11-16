import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('opens a consented workshop through the factory and removes a disabled panel', async ({
  orcaPage,
  electronApp
}, testInfo) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-workshop-e2e-'))
  await writeFile(
    join(root, 'orca-plugin.json'),
    JSON.stringify({
      manifestVersion: 1,
      publisher: 'studio-tests',
      id: 'workshop',
      name: 'Workshop test',
      version: '1.0.0',
      engines: { orca: '>=1.0.0' },
      pluginApi: 1,
      contributes: {
        panels: [{ id: 'media', title: 'Test media', entry: 'panel.html' }],
        workshops: [
          { id: 'media', title: 'Media workshop', panelId: 'media', capabilities: ['image.info'] }
        ]
      },
      capabilities: []
    })
  )
  await writeFile(join(root, 'panel.html'), '<h1>Workshop is ready</h1>')
  try {
    await orcaPage.evaluate(async (sourcePath) => {
      const settings = await window.api.settings.set({
        pluginSystemEnabled: true,
        uiLanguage: 'en'
      })
      window.__store?.setState({ settings })
      const result = await window.api.plugins.install({ kind: 'local-path', path: sourcePath })
      if (!result.ok) {
        throw new Error(result.error)
      }
      await window.api.plugins.refresh()
      window.__store?.getState().openProjectExtension('super-factory')
    }, root)
    await expect(orcaPage.locator('[data-super-factory]')).toBeVisible()
    await expect(
      orcaPage
        .getByRole('article')
        .filter({ hasText: 'Media workshop' })
        .getByRole('button', { name: 'Open workshop' })
    ).toBeDisabled()

    await orcaPage.evaluate(() => {
      const state = window.__store?.getState()
      state?.openSettingsPage()
    })
    await orcaPage.getByRole('button', { name: 'Plugins', exact: true }).click()
    await orcaPage.getByRole('tab', { name: /^Installed/ }).click()
    const row = orcaPage.locator('[data-plugin-key="studio-tests.workshop"]')
    await row.getByRole('button', { name: 'Review & enable' }).click()
    const consent = orcaPage.getByRole('dialog', { name: 'Review plugin', exact: true })
    await expect(consent).toBeVisible()
    // Capture consent and finish the entry animation in the hidden-window functional test.
    await orcaPage.screenshot({
      path: testInfo.outputPath('workshop-consent.png'),
      animations: 'disabled'
    })
    await consent.getByRole('button', { name: 'Enable plugin' }).click()
    await expect(consent).toBeHidden()
    await expect
      .poll(() =>
        orcaPage.evaluate(
          async () =>
            (await window.api.plugins.list()).find(
              (plugin) => plugin.pluginKey === 'studio-tests.workshop'
            )?.status
        )
      )
      .toBe('idle')
    await orcaPage.evaluate(() => {
      const state = window.__store?.getState()
      state?.clearSettingsTarget()
      state?.closeSettingsPage()
    })
    // Exercise the new visible entry after checking the retained caller above.
    await orcaPage.locator('[data-super-factory-nav-entry]').click()
    await expect
      .poll(() => orcaPage.evaluate(() => window.__store?.getState().activeView))
      .toBe('super-factory')
    await expect(orcaPage.locator('[data-super-factory]')).toBeVisible()
    await expect(
      orcaPage
        .getByRole('article')
        .filter({ hasText: 'Media workshop' })
        .getByRole('button', { name: 'Open workshop' })
    ).toBeEnabled()
    await orcaPage
      .getByRole('article')
      .filter({ hasText: 'Media workshop' })
      .getByRole('button', { name: 'Open workshop' })
      .click()
    await expect(
      orcaPage.frameLocator('iframe[title="Test media"]').getByRole('heading', {
        name: 'Workshop is ready'
      })
    ).toBeVisible()
    expect(
      await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
    await orcaPage.screenshot({ path: testInfo.outputPath('factory-workshop.png') })
    await orcaPage.evaluate(async () => {
      await window.api.plugins.setEnabled({ pluginKey: 'studio-tests.workshop', enabled: false })
    })
    await expect(orcaPage.locator('iframe[title="Test media"]')).toHaveCount(0)
    await expect(
      orcaPage
        .getByRole('article')
        .filter({ hasText: 'Media workshop' })
        .getByRole('button', { name: 'Open workshop' })
    ).toBeDisabled()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
