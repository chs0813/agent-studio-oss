import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
test('enhances images with original controls and reports actual denoise in hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, info) => {
  test.setTimeout(150_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(info.outputDir, 'workspace'))
  const workspace = await openEaselWorkshop(orcaPage, repo)
  await copyFile(
    join(process.cwd(), 'tests/fixtures/easel/image-input.png'),
    join(workspace, 'input.png')
  )
  const source = await readFile(join(workspace, 'input.png'))
  const hash = createHash('sha256').update(source).digest('hex')
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('image-enhance')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('image-enhance')
  await expect(frame.locator('#image-enhance-panel')).toBeVisible({ timeout: 5000 })
  await expect(frame.locator('#skill-task')).toBeVisible()
  await frame.locator('#enhance-input').fill('input.png')
  await frame.locator('#enhance-output').fill('outputs/增强验收/auto.png')
  await frame.locator('#enhance-render').click()
  await expect(frame.locator('#enhance-status')).toHaveText('已完成 · Done', { timeout: 45_000 })
  await expect(frame.locator('#enhance-report')).toContainText('放大x2')
  await expect(frame.locator('#enhance-report')).toContainText('自动对比')
  await expect(frame.locator('#enhance-preview')).toBeVisible()
  await frame.locator('#enhance-output').fill('outputs/增强验收/denoise.jpg')
  await frame.locator('#enhance-scale').fill('1')
  await frame.locator('#enhance-denoise').selectOption('true')
  await frame.locator('#enhance-render').click()
  await expect(frame.locator('#enhance-status')).toHaveText('已完成 · Done', { timeout: 45_000 })
  await expect(frame.locator('#enhance-report')).toContainText('去噪')
  await expect(frame.locator('#enhance-diagnostics')).not.toContainText('跳过')
  await expect(frame.locator('#enhance-files')).toContainText('image/jpeg')
  const output = await readFile(join(workspace, 'outputs/增强验收/denoise.jpg'))
  await frame.locator('#enhance-render').click()
  await expect(frame.locator('#enhance-status')).toContainText('exists')
  expect(await readFile(join(workspace, 'outputs/增强验收/denoise.jpg'))).toEqual(output)
  expect(
    createHash('sha256')
      .update(await readFile(join(workspace, 'input.png')))
      .digest('hex')
  ).toBe(hash)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
  await frame.locator('#image-enhance-panel').scrollIntoViewIfNeeded()
  await orcaPage.screenshot({ path: join(info.outputDir, 'image-enhance-workshop.png') })
})
