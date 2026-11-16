import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })
test('exports original static SVG and every GIF chart from the hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, info) => {
  test.setTimeout(150_000)
  await mkdir(info.outputDir, { recursive: true })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(info.outputDir, 'workspace'))
  const workspace = await openEaselWorkshop(orcaPage, repo)
  const dsl =
    'infographic sequence-timeline-simple\ndata\n  title 内容生产流程\n  sequences\n    - label 调研\n      desc 明确受众\n    - label 创作\n      desc 完整内容\n    - label 复盘\n      desc 实际数据\n'
  await writeFile(join(workspace, 'outline.dsl'), dsl)
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('infographic')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('infographic')
  await expect(frame.locator('#skill-task')).toBeVisible()
  await expect(frame.locator('#infographic-export-panel')).toBeVisible()
  await expect(frame.locator('#mindmap-export-panel')).toBeHidden()
  await expect(frame.locator('#document-export-panel')).toBeHidden()
  await frame.locator('#infographic-input').fill('outline.dsl')
  await frame.locator('#infographic-output').fill('outputs/信息图验收/infographic.html')
  await frame.locator('#infographic-svg').selectOption('true')
  await frame.locator('#infographic-render').click()
  await expect(frame.locator('#infographic-status')).toHaveText('已完成 · Done', {
    timeout: 60_000
  })
  const svg = await readFile(join(workspace, 'outputs/信息图验收/infographic.svg'), 'utf8')
  for (const label of [
    '内容生产流程',
    '调研',
    '明确受众',
    '创作',
    '完整内容',
    '复盘',
    '实际数据'
  ]) {
    expect(svg).toContain(label)
  }
  await expect(frame.locator('#infographic-files')).toContainText('image/svg+xml')
  await frame.locator('#infographic-render').click()
  await expect(frame.locator('#infographic-status')).toContainText('exists')
  expect(await readFile(join(workspace, 'outputs/信息图验收/infographic.svg'), 'utf8')).toBe(svg)
  await frame.locator('#infographic-mode').selectOption('gif')
  await expect(frame.locator('#infographic-gif-options')).toBeVisible()
  await expect(frame.locator('#infographic-static-options')).toBeHidden()
  await frame.locator('#infographic-width').fill('900')
  await frame.locator('#infographic-fps').fill('8')
  await frame.locator('#infographic-duration').fill('1')
  const cases = [
    {
      chart: 'bar-race',
      style: 'ring',
      data: { title: '账号增长', times: ['一月', '二月'], series: { 甲: [10, 30], 乙: [20, 25] } }
    },
    {
      chart: 'count-up',
      style: 'ring',
      data: { title: '内容成果', items: [{ label: '阅读', value: 299, suffix: '次' }] }
    },
    { chart: 'progress', style: 'ring', data: { label: '完成进度', value: 70, max: 100 } },
    { chart: 'progress', style: 'bar', data: { label: '完成进度', value: 70, max: 100 } },
    {
      chart: 'line-grow',
      style: 'ring',
      data: { title: '实际趋势', x: ['一月', '二月', '三月'], series: { 阅读: [10, 25, 40] } }
    }
  ]
  for (const item of cases) {
    const name = `${item.chart}-${item.style}`
    await writeFile(join(workspace, `${name}.json`), JSON.stringify(item.data))
    await frame.locator('#infographic-chart').selectOption(item.chart)
    await frame.locator('#infographic-style').selectOption(item.style)
    await frame.locator('#infographic-input').fill(`${name}.json`)
    await frame.locator('#infographic-output').fill(`outputs/信息图验收/${name}.gif`)
    await frame.locator('#infographic-render').click()
    await expect(frame.locator('#infographic-status')).toHaveText('已完成 · Done', {
      timeout: 60_000
    })
    const gif = await readFile(join(workspace, `outputs/信息图验收/${name}.gif`))
    expect(gif.subarray(0, 6).toString()).toBe('GIF89a')
    expect(gif.readUInt16LE(6)).toBe(900)
    await expect(frame.locator('#infographic-preview')).toBeVisible()
    await expect
      .poll(() =>
        frame
          .locator('#infographic-preview')
          .evaluate((image) =>
            image instanceof HTMLImageElement && image.complete ? image.naturalWidth : 0
          )
      )
      .toBeGreaterThan(0)
    await expect(frame.locator('#infographic-files')).toContainText('帧')
  }
  expect(await readFile(join(workspace, 'outline.dsl'), 'utf8')).toBe(dsl)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
  await orcaPage.screenshot({ path: join(info.outputDir, 'infographic-workshop.png') })
  await frame.locator('#infographic-preview').scrollIntoViewIfNeeded()
  await orcaPage.screenshot({ path: join(info.outputDir, 'infographic-preview.png') })
})
