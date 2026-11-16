import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('exports original interactive mindmap HTML and PNG through the hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, testInfo) => {
  test.setTimeout(120_000)
  await mkdir(testInfo.outputDir, { recursive: true })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(testInfo.outputDir, 'workspace')
  )
  const workspace = await openEaselWorkshop(orcaPage, repoPath)
  const outline =
    '# 内容策略\n## 选题\n- 热点\n- 痛点\n## 形式\n- 图文\n- 视频\n## 渠道\n- 小红书\n- 抖音\n'
  await writeFile(join(workspace, 'outline.md'), outline)
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('mindmap')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('mindmap')
  await expect(frame.locator('#skill-task')).toBeVisible()
  await expect(frame.locator('#mindmap-export-panel')).toBeVisible()
  await expect(frame.locator('#document-export-panel')).toBeHidden()
  await frame.locator('#mindmap-input').fill('outline.md')
  await frame.locator('#mindmap-output').fill('mindmap.html')
  await frame.locator('#mindmap-png').selectOption('true')
  await frame.locator('#mindmap-render').click()
  await expect(frame.locator('#mindmap-status')).toHaveText('已完成 · Done', { timeout: 60_000 })
  await expect(frame.locator('#mindmap-files')).toContainText('mindmap.html')
  await expect(frame.locator('#mindmap-files')).toContainText('mindmap.png')
  await expect(frame.locator('#mindmap-preview')).toBeVisible()
  expect(
    await frame
      .locator('#mindmap-preview')
      .evaluate((image: HTMLImageElement) => image.naturalWidth)
  ).toBeGreaterThan(0)
  await orcaPage.screenshot({ path: testInfo.outputPath('mindmap-workshop.png') })
  const html = await readFile(join(workspace, 'mindmap.html'))
  const png = await readFile(join(workspace, 'mindmap.png'))
  expect(html.toString()).toContain('markmap-autoloader@0.18')
  expect(png.subarray(0, 4).toString('hex')).toBe('89504e47')
  expect(png.readUInt32BE(16)).toBe(3200)
  expect(png.readUInt32BE(20)).toBeGreaterThanOrEqual(2000)
  await testInfo.attach('mindmap.html', { body: html, contentType: 'text/html' })
  await testInfo.attach('mindmap.png', { body: png, contentType: 'image/png' })
  const browser = await runProcess({
    program: process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
    args: [
      '-B',
      resolve('tests/tools/verify-easel-mindmap-interactivity.py'),
      '--html',
      join(workspace, 'mindmap.html'),
      '--evidence-dir',
      testInfo.outputDir
    ],
    env: {
      ...process.env,
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8'
    },
    timeoutMs: 90_000,
    maxOutputBytes: 64 * 1024,
    detached: process.platform !== 'win32',
    terminationBarrier: true
  })
  expect(browser.code, browser.stderr).toBe(0)
  await frame.locator('#mindmap-render').click()
  await expect(frame.locator('#mindmap-status')).toHaveAttribute('role', 'alert')
  await expect(frame.locator('#mindmap-result')).toBeHidden()
  expect(
    createHash('sha256')
      .update(await readFile(join(workspace, 'mindmap.png')))
      .digest('hex')
  ).toBe(createHash('sha256').update(png).digest('hex'))
  expect(await readFile(join(workspace, 'mindmap.html'))).toEqual(html)
  expect(await readFile(join(workspace, 'outline.md'), 'utf8')).toBe(outline)
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
})
