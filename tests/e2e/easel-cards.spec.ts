import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
test('renders and audits original cards before publication in hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, info) => {
  test.setTimeout(180_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, info.outputDir)
  const workspace = await openEaselWorkshop(orcaPage, repo)
  for (const name of ['quote', 'cards', 'sparse', 'poster', 'poster-sparse']) {
    await copyFile(
      join(process.cwd(), 'tests/fixtures/easel-cards', `${name}.html`),
      join(workspace, `${name}.html`)
    )
  }
  const source = await readFile(join(workspace, 'quote.html'))
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('card-')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('card-quote')
  await expect(frame.locator('#cards-panel')).toBeVisible()
  await frame.locator('#cards-input').fill('quote.html')
  await frame.locator('#cards-output').fill('outputs/卡片验收/quote')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toHaveText('已完成 · Done', { timeout: 105_000 })
  await expect(frame.locator('#cards-report')).toContainText('"pass": true')
  await expect(frame.locator('#cards-preview')).toBeVisible()
  await frame.locator('#cards-panel').scrollIntoViewIfNeeded()
  await orcaPage.screenshot({ path: join(info.outputDir, 'cards-passed.png') })
  await frame.locator('#skill-list').selectOption('card-xiaohongshu')
  await frame.locator('#cards-variant').selectOption('xiaohongshu')
  await frame.locator('#cards-input').fill('cards.html')
  await frame.locator('#cards-output').fill('outputs/卡片验收/series')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toHaveText('已完成 · Done', { timeout: 105_000 })
  await expect(frame.locator('#cards-files')).toContainText('card_3.png')
  await frame.locator('#cards-panel details summary').click()
  await frame
    .locator('#cards-audit-input')
    .fill(
      'outputs/卡片验收/series/card_1.png\noutputs/卡片验收/series/card_2.png\noutputs/卡片验收/series/card_3.png'
    )
  await frame.locator('#cards-audit').click()
  await expect(frame.locator('#cards-status')).toHaveText('已完成 · Done', { timeout: 105_000 })
  await frame.locator('#cards-input').fill('sparse.html')
  await frame.locator('#cards-output').fill('outputs/卡片验收/rejected')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toContainText('Audit rejected', { timeout: 105_000 })
  await expect(frame.locator('#cards-report')).toContainText('"pass": false')
  expect(await readFile(join(workspace, 'quote.html'))).toEqual(source)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
  await orcaPage.screenshot({ path: join(info.outputDir, 'cards-rejected.png') })
  await frame.locator('#skill-query').fill('poster-hero')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('poster-hero')
  await expect(frame.locator('#cards-panel')).toBeVisible()
  await expect(frame.locator('#cards-variant')).toHaveValue('poster')
  await expect(frame.locator('#skill-content')).toContainText('1080×1920')
  await frame.locator('#cards-input').fill('poster.html')
  await frame.locator('#cards-output').fill('outputs/海报验收/passed')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toHaveText('已完成 · Done', { timeout: 105_000 })
  await expect(frame.locator('#cards-files')).toContainText('poster.png')
  await expect(frame.locator('#cards-report')).toContainText('2160x3840')
  await orcaPage.screenshot({ path: join(info.outputDir, 'poster-passed.png') })
  await frame.locator('#cards-input').fill('poster-sparse.html')
  await frame.locator('#cards-output').fill('outputs/海报验收/rejected')
  await frame.locator('#cards-render').click()
  await expect(frame.locator('#cards-status')).toContainText('Audit rejected', { timeout: 105_000 })
  await expect(frame.locator('#cards-report')).toContainText('"pass": false')
  await orcaPage.screenshot({ path: join(info.outputDir, 'poster-rejected.png') })
})
