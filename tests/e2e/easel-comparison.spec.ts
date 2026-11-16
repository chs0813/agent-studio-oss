import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
test('renders original comparison platform sizes in hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, info) => {
  test.setTimeout(180_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, info.outputDir)
  const workspace = await openEaselWorkshop(orcaPage, repo)
  for (const size of ['weibo', 'xiaohongshu', 'wechat', 'auto', 'sparse']) {
    await copyFile(
      join(process.cwd(), 'tests/fixtures/easel-comparison', `${size}.html`),
      join(workspace, `${size}.html`)
    )
  }
  const source = await readFile(join(workspace, 'auto.html'))
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('comparison-card')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('comparison-card')
  await expect(frame.locator('#cards-panel')).toBeVisible()
  await expect(frame.locator('#cards-variant')).toHaveValue('comparison')
  await expect(frame.locator('#cards-size-row')).toBeVisible()
  await expect(frame.locator('#skill-content')).toContainText('至少 2 个来源')
  for (const [size, dimensions] of [
    ['weibo', '2160x2160'],
    ['xiaohongshu', '2160x2880'],
    ['wechat', '2160x3840'],
    ['auto', '2160x4320']
  ]) {
    await frame.locator('#cards-size').selectOption(size)
    await frame.locator('#cards-input').fill(`${size}.html`)
    await frame.locator('#cards-output').fill(`outputs/对比验收/${size}`)
    await frame.locator('#cards-render').click()
    await expect(frame.locator('#cards-status')).toHaveText('已完成 · Done', { timeout: 105_000 })
    await expect(frame.locator('#cards-files')).toContainText('comparison.png')
    await expect(frame.locator('#cards-report')).toContainText(dimensions)
  }
  await orcaPage.screenshot({ path: join(info.outputDir, 'comparison-passed.png') })
  await frame.locator('#cards-size').selectOption('xiaohongshu')
  await frame.locator('#cards-input').fill('sparse.html')
  await frame.locator('#cards-output').fill('outputs/对比验收/rejected')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toContainText('Audit rejected', { timeout: 105_000 })
  await expect(frame.locator('#cards-report')).toContainText('"pass": false')
  await orcaPage.screenshot({ path: join(info.outputDir, 'comparison-rejected.png') })
  await frame.locator('#cards-variant').selectOption('quote')
  await expect(frame.locator('#cards-size-row')).toBeHidden()
  expect(await readFile(join(workspace, 'auto.html'))).toEqual(source)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
})
