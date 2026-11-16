import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@stablyai/playwright-test'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'

async function openServices(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const settings = await window.api.settings.set({ uiLanguage: 'en', pluginSystemEnabled: true })
    window.__store?.setState({ settings })
  })
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await window.api.plugins.list()).find(
            (entry) => entry.pluginKey === 'agent-studio.easel'
          )?.status
      )
    )
    .toMatch(/^(pending|idle)$/)
  await page.evaluate(async () => {
    const plugin = (await window.api.plugins.list()).find(
      (entry) => entry.pluginKey === 'agent-studio.easel'
    )
    if (!plugin?.consentFingerprint) {
      throw new Error('Bundled Easel unavailable')
    }
    if (plugin.status === 'pending') {
      await window.api.plugins.consent({
        pluginKey: plugin.pluginKey,
        reviewedFingerprint: plugin.consentFingerprint,
        decision: 'approve'
      })
    }
    window.__store?.getState().openProjectExtension('super-factory')
  })
  await expect(page.locator('iframe[title="Easel"]')).toHaveCount(0)
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  const frame = page.frameLocator('iframe[title="Easel"]')
  await expect
    .poll(() => frame.locator('body').evaluate(() => document.readyState))
    .toBe('complete')
  await frame.locator('[data-tab="services"]').click()
  await expect(frame.locator('#service-status')).toHaveText('已完成 · Done')
}

test('persists media parameters and masked credentials across an actual hidden app restart', async ({
  browserName: _browserName
}, testInfo) => {
  const session = await createRestartSession(testInfo)
  let current = await session.launch({ extraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
  const token = 'fixtureHiddenMediaCredential20261005'
  try {
    await openServices(current.page)
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('body').evaluate((body) => {
      window.addEventListener('message', (event) => {
        if (event.data?.type === 'orca-panel-action-result') {
          body.dataset.responses = (body.dataset.responses || '') + JSON.stringify(event.data)
        }
      })
    })
    const catalogue = JSON.parse(
      await readFile(
        join(
          process.cwd(),
          'resources/plugins/launch/agent-studio.easel/modules/vendor/service-catalogue.json'
        ),
        'utf8'
      )
    )
    await expect(frame.locator('#service-group option')).toHaveCount(catalogue.groups.length)
    await frame.locator('#service-IMG_BASE_URL').fill('https://media.example.invalid/v1')
    await frame.locator('#service-save-IMG_BASE_URL').click()
    await expect(frame.locator('#service-status')).toHaveText('已完成 · Done')
    await frame.locator('#service-IMG_API_KEY').fill(token)
    await frame.locator('#service-save-IMG_API_KEY').click()
    await expect(frame.locator('#service-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#service-IMG_API_KEY')).toHaveValue('')
    await expect(frame.locator('#service-readiness')).toContainText('必填项齐全')
    expect(await frame.locator('body').getAttribute('data-responses')).not.toContain(token)
    const data = join(session.userDataDir, 'plugins-data', 'agent-studio.easel')
    const vault = await readFile(join(data, 'secrets.json.enc'), 'utf8')
    expect(vault).toContain('electron-safe-storage-v1')
    expect(vault).not.toContain(token)
    expect(await readFile(join(data, 'settings.json'), 'utf8')).not.toContain(token)
    expect(
      await current.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
    await session.close(current.app)
    current = await session.launch({ extraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
    await openServices(current.page)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await expect(frame.locator('#service-IMG_BASE_URL')).toHaveValue(
      'https://media.example.invalid/v1'
    )
    await expect(frame.locator('#service-IMG_API_KEY')).toHaveValue('')
    await expect(frame.locator('[data-field-status="IMG_API_KEY"]')).toContainText('已填写')
    await current.page.screenshot({ path: testInfo.outputPath('easel-services-after-restart.png') })
    await frame.locator('#service-clear-IMG_API_KEY').click()
    await expect(frame.locator('#service-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('[data-field-status="IMG_API_KEY"]')).toContainText('未填写')
    await expect(frame.locator('#service-IMG_BASE_URL')).toHaveValue(
      'https://media.example.invalid/v1'
    )
    expect(
      await current.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
  } finally {
    await session.close(current.app)
    await session.dispose()
  }
})
