import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
test('analyzes CSV JSON XLSX and exports offline report with original PNG in hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, info) => {
  test.setTimeout(180_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(info.outputDir, 'workspace'))
  const workspace = await openEaselWorkshop(orcaPage, repo)
  const rows = [
    { 日期: '2026-10-01', 销量: 10, 金额: 100, 区域: '华东' },
    { 日期: '2026-10-02', 销量: 20, 金额: 200, 区域: '华北' },
    { 日期: '2026-10-03', 销量: 30, 金额: 300, 区域: '华东' }
  ]
  await writeFile(
    join(workspace, 'sales.csv'),
    '日期,销量,金额,区域\n2026-10-01,10,100,华东\n2026-10-02,20,200,华北\n2026-10-03,30,300,华东\n'
  )
  await writeFile(join(workspace, 'sales.json'), JSON.stringify(rows))
  await promisify(execFile)(process.env.ORCA_MEDIA_PYTHON || 'python3', [
    '-c',
    'import pandas as pd,json,sys; pd.DataFrame(json.loads(sys.argv[1])).to_excel(sys.argv[2],index=False)',
    JSON.stringify(rows),
    join(workspace, 'sales.xlsx')
  ])
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('data-report')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('data-report')
  await expect(frame.locator('#skill-task')).toBeVisible()
  await expect(frame.locator('#data-report-panel')).toBeVisible({ timeout: 5000 })
  await expect(frame.locator('#infographic-export-panel')).toBeHidden()
  for (const extension of ['csv', 'json', 'xlsx']) {
    await frame.locator('#data-report-input').fill(`sales.${extension}`)
    await frame.locator('#data-report-analyze').click()
    await expect(frame.locator('#data-report-status')).toHaveText('已完成 · Done', {
      timeout: 90_000
    })
    await expect(frame.locator('#data-report-overview')).toContainText('"sum": 60')
    await expect(frame.locator('#data-report-overview')).toContainText('"median": 200')
    await frame.locator('#data-report-output').fill(`outputs/数据报告/${extension}.html`)
    await frame.locator('#data-report-title').fill('真实销售报告')
    await frame.locator('#data-report-insights').fill('销量合计60\n金额合计600\n华东销量40')
    await frame.locator('#data-report-png').selectOption(extension === 'csv' ? 'true' : 'false')
    await frame.locator('#data-report-render').click()
    await expect(frame.locator('#data-report-status')).toHaveText('已完成 · Done', {
      timeout: 90_000
    })
    await expect(frame.locator('#data-report-files')).toContainText(
      `outputs/数据报告/${extension}.html`
    )
    const html = await readFile(join(workspace, `outputs/数据报告/${extension}.html`), 'utf8')
    expect(html.match(/data:image\/png;base64,/g)?.length).toBe(3)
    expect(html).toContain('华东销量40')
    expect(html).not.toContain('<script')
    if (extension === 'csv') {
      await expect(frame.locator('#data-report-preview')).toBeVisible()
      expect(
        await frame
          .locator('#data-report-preview')
          .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)
      ).toBe(true)
      await frame.locator('#data-report-preview').scrollIntoViewIfNeeded()
      await orcaPage.screenshot({ path: join(info.outputDir, 'data-report-preview.png') })
    }
  }
  const before = await readFile(join(workspace, 'outputs/数据报告/xlsx.html'))
  await frame.locator('#data-report-render').click()
  await expect(frame.locator('#data-report-status')).toContainText('exists')
  expect(await readFile(join(workspace, 'outputs/数据报告/xlsx.html'))).toEqual(before)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
  await frame.locator('#data-report-panel').scrollIntoViewIfNeeded()
  await orcaPage.screenshot({ path: join(info.outputDir, 'data-report-workshop.png') })
})
