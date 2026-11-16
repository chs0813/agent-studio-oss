import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, test } from './helpers/orca-app'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('edits a profile, renders a template, and selects archived/restored assets in one workspace', async ({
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
  await writeFile(join(workspace, 'content-fixture.md'), 'Original asset content\n')
  for (let index = 0; index < 50; index += 1) {
    const directory = join(workspace, '.easel-studio/profiles', `existing-${index}`)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'identity.md'), 'Existing isolated profile')
  }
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
  await frame.locator('[data-tab="profiles"]').click()
  await expect(frame.locator('#profile-status')).toHaveText('已完成 · Done')
  await frame.locator('#profile-name').fill('品牌画像')
  await frame.locator('#profile-create').click()
  await expect(frame.locator('#profile-list')).toHaveValue('品牌画像')
  await expect(frame.locator('#profile-file option')).toHaveCount(6)
  await expect(frame.locator('#profile-status')).toHaveText('已完成 · Done')
  await frame.locator('#profile-content').fill('以清晰、可信的语言解释产品。')
  const filename = await frame.locator('#profile-file').inputValue()
  await frame.locator('#profile-save').click()
  await expect(frame.locator('#profile-status')).toHaveText('已完成 · Done')
  expect(
    await readFile(join(workspace, '.easel-studio', 'profiles', '品牌画像', filename), 'utf8')
  ).toBe('以清晰、可信的语言解释产品。')
  await frame.locator('#profile-select').click()
  await expect(frame.locator('#profile-selection')).toContainText('品牌画像')
  await expect(frame.locator('#profile-list')).toHaveValue('品牌画像')

  await frame.locator('[data-tab="templates"]').click()
  await expect(frame.locator('#template-status')).toHaveText('已完成 · Done')
  await frame.locator('#template-new').click()
  await frame.locator('#template-name').fill('发布模板')
  await frame.locator('#template-description').fill('使用已有画像的内容模板')
  await frame.locator('#template-content').fill('欢迎了解 {{product}}。')
  await frame.locator('#template-save').click()
  await expect(frame.locator('#template-list')).toHaveValue('发布模板')
  await expect(frame.locator('#template-status')).toHaveText('已完成 · Done')
  await frame.locator('#template-values').fill('{"product":"Studio"}')
  await frame.locator('#template-output').fill('outputs/content-draft.md')
  await frame.locator('#template-use').click()
  await expect(frame.locator('#template-result')).toContainText('欢迎了解 Studio。')
  await expect(frame.locator('#template-status')).toHaveText('已完成 · Done')
  expect(await readFile(join(workspace, 'outputs/content-draft.md'), 'utf8')).toContain(
    '欢迎了解 Studio。'
  )
  await expect(frame.locator('#template-list option')).toHaveText('发布模板 · 1 次')

  await frame.locator('[data-tab="assets"]').click()
  await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
  await frame.locator('#asset-paths').fill('content-fixture.md\n../outside.md')
  await frame.locator('#asset-import').click()
  await expect(frame.locator('#asset-list .asset-row')).toHaveCount(1)
  await expect(frame.locator('#asset-detail')).toContainText('outside.md')
  const assetRow = frame.locator('#asset-list .asset-row')
  await assetRow.getByRole('checkbox').check()
  await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
  await assetRow.getByRole('button', { name: '查看', exact: true }).click()
  await expect(frame.locator('#asset-detail')).toContainText('Original asset content')
  await assetRow.getByRole('button', { name: '归档', exact: true }).click()
  await expect(frame.locator('#asset-list .asset-row')).toHaveCount(0)
  await frame.locator('#asset-archived').check()
  await expect(frame.locator('#asset-list .asset-row')).toHaveCount(1)
  await frame
    .locator('#asset-list .asset-row')
    .getByRole('button', { name: '恢复', exact: true })
    .click()
  await expect(frame.locator('#asset-list .asset-row')).toHaveCount(0)
  await frame.locator('#asset-archived').uncheck()
  await expect(frame.locator('#asset-list .asset-row')).toHaveCount(1)
  await frame.locator('#asset-list .asset-row').getByRole('checkbox').check()
  await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
  const index = JSON.parse(await readFile(join(workspace, '.easel-studio/assets.json'), 'utf8'))
  const selection = JSON.parse(
    await readFile(join(workspace, '.easel-studio/selection.json'), 'utf8')
  )
  expect(index.assets).toHaveLength(1)
  expect(selection.profile).toBe('品牌画像')
  expect(selection.assets).toEqual([index.assets[0].id])
  const imported = await readFile(join(workspace, index.assets[0].path))
  expect(index.assets[0].sha256).toBe(
    `sha256:${createHash('sha256').update(imported).digest('hex')}`
  )
  expect(await readFile(join(workspace, 'content-fixture.md'), 'utf8')).toBe(
    'Original asset content\n'
  )
  await orcaPage.screenshot({ path: testInfo.outputPath('easel-content-workshop.png') })
})
