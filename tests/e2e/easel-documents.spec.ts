import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('exports real HTML PDF and long PNG from the hidden workshop', async ({
  orcaPage,
  electronApp,
  testRepoPath
}, testInfo) => {
  await mkdir(testInfo.outputDir, { recursive: true })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(testInfo.outputDir, 'workspace')
  )
  const workspacePath = await openEaselWorkshop(orcaPage, repoPath)
  const markdown =
    '# 文稿导出\n\n中文正文 **加粗**。\n\n| 名称 | 值 |\n| --- | --- |\n| 课程 | 299元 |\n\n![图片](document-input.png)\n'
  await writeFile(join(workspacePath, 'document-input.md'), markdown)
  await copyFile(
    resolve('tests/fixtures/easel/image-input.png'),
    join(workspacePath, 'document-input.png')
  )
  const frame = orcaPage.frameLocator('iframe[title="Easel"]')
  await frame.locator('[data-tab="skills"]').click()
  await frame.locator('#skill-query').fill('doc-convert')
  await frame.locator('#skill-refresh').click()
  await expect(frame.locator('#skill-status')).toHaveText('已完成 · Done')
  await frame.locator('#skill-list').selectOption('doc-convert')
  await expect(frame.locator('#skill-task')).toBeVisible()
  await frame.locator('#document-input').fill('document-input.md')
  for (const format of ['html', 'pdf', 'png']) {
    await frame.locator('#document-format').selectOption(format)
    const outputPath = `document-result.${format}`
    await frame.locator('#document-output').fill(outputPath)
    await frame.locator('#document-convert').click()
    await expect(frame.locator('#document-status')).toHaveText('已完成 · Done', { timeout: 40_000 })
    await expect(frame.locator('#document-file')).toContainText(outputPath)
    const data = await readFile(join(workspacePath, outputPath))
    expect(data.length).toBeGreaterThan(1000)
    expect(
      data.subarray(0, format === 'html' ? 15 : 4).toString(format === 'png' ? 'hex' : 'utf8')
    ).toBe(format === 'html' ? '<!DOCTYPE html>' : format === 'pdf' ? '%PDF' : '89504e47')
    await testInfo.attach(outputPath, {
      body: data,
      contentType:
        format === 'html' ? 'text/html' : format === 'pdf' ? 'application/pdf' : 'image/png'
    })
    if (format === 'png') {
      await expect(frame.locator('#document-preview')).toBeVisible()
      expect(
        await frame
          .locator('#document-preview')
          .evaluate((image: HTMLImageElement) => image.naturalWidth)
      ).toBeGreaterThan(0)
      await orcaPage.screenshot({ path: testInfo.outputPath('document-preview.png') })
    }
  }
  const before = createHash('sha256')
    .update(await readFile(join(workspacePath, 'document-result.png')))
    .digest('hex')
  await frame.locator('#document-convert').click()
  await expect(frame.locator('#document-status')).toHaveAttribute('role', 'alert')
  await expect(frame.locator('#document-result')).toBeHidden()
  expect(
    createHash('sha256')
      .update(await readFile(join(workspacePath, 'document-result.png')))
      .digest('hex')
  ).toBe(before)
  expect(await readFile(join(workspacePath, 'document-input.md'), 'utf8')).toBe(markdown)
  await orcaPage.getByText('document-result.pdf', { exact: true }).click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'View File', exact: true }).click()
  await orcaPage.getByRole('button', { name: 'All workshops', exact: true }).click()
  await orcaPage.getByRole('button', { name: 'Back to project', exact: true }).click()
  await expect(orcaPage.locator('.pdfViewer .page canvas').first()).toBeVisible()
  await orcaPage.screenshot({ path: testInfo.outputPath('document-pdf-viewer.png') })
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible() && !window.isFocused())
    )
  ).toBe(true)
})
