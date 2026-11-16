import { join } from 'node:path'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { createEaselLegacyFixture, easelSourceFingerprints } from './helpers/easel-legacy-fixture'

test('imports original content once and preserves source and grants through hidden app restart and rollback', async ({
  testRepoPath
}, testInfo) => {
  const session = createRestartSession(testInfo, { ORCA_BACKGROUND_LAUNCH: '1' })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(session.userDataDir, 'workspace')
  )
  let current = await session.launch()
  const source = join(session.userDataDir, 'legacy-source')
  try {
    await createEaselLegacyFixture(source)
    const original = await easelSourceFingerprints(source)
    const workspace = await openEaselWorkshop(current.page, repoPath)
    await current.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, source)
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="migrations"]').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await frame.locator('#migration-choose').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-detail')).toContainText('新增 New 4')
    await frame.locator('#migration-apply').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-detail')).toContainText('applied')
    await expect(frame.locator('#migration-apply')).toBeDisabled()
    await frame.locator('#migration-choose').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-list option')).toHaveCount(1)
    await frame.locator('[data-tab="profiles"]').click()
    await expect(frame.locator('#profile-status')).toHaveText('已完成 · Done')
    await frame.locator('#profile-list').selectOption('旧课程画像')
    await expect(frame.locator('#profile-content')).toHaveValue(/299元/)
    await frame.locator('[data-tab="templates"]').click()
    await expect(frame.locator('#template-status')).toHaveText('已完成 · Done')
    await frame.locator('#template-list').selectOption('旧课程模板')
    await expect(frame.locator('#template-content')).toHaveValue('每周二20:00开课，{{price}}元。\n')
    await frame.locator('[data-tab="assets"]').click()
    await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#asset-list')).toContainText('旧素材.txt')
    await expect(frame.locator('#asset-list')).toContainText('原图.png')
    await frame
      .locator('.asset-row')
      .filter({ hasText: '原图.png' })
      .getByRole('button', { name: '查看', exact: true })
      .click()
    await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#asset-preview')).toBeVisible()
    expect(
      await current.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
    await session.close(current.app)
    current = await session.launch()
    expect(await openEaselWorkshop(current.page, repoPath)).toBe(workspace)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="migrations"]').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-detail')).toContainText('applied')
    await expect(frame.locator('#migration-list option')).toHaveCount(1)
    await current.page.screenshot({ path: testInfo.outputPath('easel-import-after-restart.png') })
    await frame.locator('#migration-rollback').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-detail')).toContainText('rolled_back')
    await expect(frame.locator('#migration-rollback')).toBeDisabled()
    const receipts = join(workspace, '.easel-studio', 'migrations')
    const originalReceipt = await readFile(join(receipts, (await readdir(receipts))[0]), 'utf8')
    const selectedId = await frame.locator('#migration-list').inputValue()
    for (let index = 1; index <= 55; index++) {
      const id = index.toString(16).padStart(64, '0')
      const receipt: unknown = JSON.parse(originalReceipt)
      if (!receipt || typeof receipt !== 'object') {
        throw new Error('Invalid fixture receipt')
      }
      await writeFile(
        join(receipts, `${id}.json`),
        JSON.stringify({
          ...receipt,
          id,
          createdAt: `2099-01-01T00:00:${index.toString().padStart(2, '0')}Z`
        })
      )
    }
    await frame.locator('#migration-refresh').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#migration-list')).toHaveValue(selectedId)
    await expect(frame.locator('#migration-list option')).toHaveCount(51)
    await frame.locator('#migration-receipts-more').click()
    await expect(frame.locator('#migration-list option')).toHaveCount(56)
    await expect(frame.locator('#migration-receipts-more')).toBeHidden()
    await frame.locator('[data-tab="profiles"]').click()
    await expect(frame.locator('#profile-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#profile-list option[value="旧课程画像"]')).toHaveCount(0)
    await frame.locator('[data-tab="assets"]').click()
    await expect(frame.locator('#asset-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#asset-list')).not.toContainText('旧素材.txt')
    expect(await easelSourceFingerprints(source)).toEqual(original)
    expect(await readFile(join(source, '.env'), 'utf8')).toBe('fixture-credential-not-imported')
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
