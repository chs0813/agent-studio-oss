import { createHash } from 'node:crypto'
import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('resizes an image in bundled Easel and preserves the original', async ({
  orcaPage
}, testInfo) => {
  const workspace = await orcaPage.evaluate(() => {
    const state = window.__store?.getState()
    const worktree = state?.allWorktrees().find((entry) => entry.id === state.activeWorktreeId)
    if (!worktree) {
      throw new Error('Test workspace unavailable')
    }
    return worktree.path
  })
  const input = join(workspace, 'easel-fixture.png')
  await copyFile(join(process.cwd(), 'tests/fixtures/easel/image-input.png'), input)
  const original = createHash('sha256')
    .update(await readFile(input))
    .digest('hex')
  await orcaPage.evaluate(async () => {
    const settings = await window.api.settings.set({ uiLanguage: 'en', pluginSystemEnabled: true })
    window.__store?.setState({ settings })
  })
  await expect
    .poll(() =>
      orcaPage.evaluate(
        async () =>
          (await window.api.plugins.list()).find(
            (plugin) => plugin.pluginKey === 'agent-studio.easel'
          )?.status
      )
    )
    .toBe('pending')
  await orcaPage.evaluate(async () => {
    const plugin = (await window.api.plugins.list()).find(
      (entry) => entry.pluginKey === 'agent-studio.easel'
    )
    if (!plugin?.consentFingerprint) {
      throw new Error('Bundled Easel missing')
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
  await frame.locator('#input').fill('easel-fixture.png')
  await frame.getByRole('button', { name: /Inspect image/ }).click()
  await expect(frame.locator('#status')).toContainText('48 × 24')
  await expect(frame.locator('#preview')).toBeVisible()
  await frame.locator('#output').fill('outputs/easel-ui-result.png')
  await frame.locator('#width').fill('24')
  await frame.locator('#height').fill('12')
  await frame.getByRole('button', { name: /Resize image/ }).click()
  await expect(frame.locator('#status')).toContainText('outputs/easel-ui-result.png')
  await expect(frame.locator('#status')).toContainText('24 × 12')
  const generated = await readFile(join(workspace, 'outputs/easel-ui-result.png'))
  expect([generated.readUInt32BE(16), generated.readUInt32BE(20)]).toEqual([24, 12])
  expect(
    createHash('sha256')
      .update(await readFile(input))
      .digest('hex')
  ).toBe(original)
  await orcaPage.screenshot({ path: testInfo.outputPath('easel-image-output.png') })
  await frame.getByRole('button', { name: /Resize image/ }).click()
  await expect(frame.getByRole('alert')).toContainText('choose a new filename')
  expect(await readFile(join(workspace, 'outputs/easel-ui-result.png'))).toEqual(generated)
  await frame.locator('#input').fill('missing.png')
  await frame.getByRole('button', { name: /Inspect image/ }).click()
  await expect(frame.getByRole('alert')).toContainText('Image processing failed')
  await testInfo.attach('image-evidence', {
    body: JSON.stringify({
      original,
      generatedSha256: createHash('sha256').update(generated).digest('hex'),
      dimensions: [24, 12]
    }),
    contentType: 'application/json'
  })
})
