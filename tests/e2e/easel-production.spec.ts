import { join } from 'node:path'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test('runs actual production, shows artifacts and recovers completed results after a hidden restart', async ({
  testRepoPath
}, testInfo) => {
  const session = createRestartSession(testInfo, {
    ORCA_BACKGROUND_LAUNCH: '1',
    ...(process.env.ORCA_MEDIA_PYTHON ? { ORCA_MEDIA_PYTHON: process.env.ORCA_MEDIA_PYTHON } : {})
  })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(session.userDataDir, 'workspace'))
  let current = await session.launch()
  try {
    current.page.on('pageerror', (error) => console.error('Production UI error:', error.message))
    const workspace = await openEaselWorkshop(current.page, repo)
    const context = await current.page.evaluate(async () => ({
      renderer: window.__store?.getState().activeWorktreeId,
      persisted: (await window.api.session.get()).activeWorktreeId
    }))
    expect(context.renderer).toBe(context.persisted)
    const source = join(workspace, 'shot.png')
    execFileSync(
      process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
      [
        '-c',
        'from PIL import Image; import sys; Image.new("RGB",(64,64),"red").save(sys.argv[1])',
        source
      ],
      { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }
    )
    const before = await readFile(source)
    await writeFile(
      join(workspace, 'script.md'),
      '口播：Incomplete script for a deliberate validation failure.'
    )
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="production"]').click()
    await expect(frame.locator('#production-history-message')).toContainText('0 条')
    await frame.locator('#sv-size').fill('64x64')
    await frame
      .locator('#sv-shots')
      .fill('[{"imagePath":"shot.png","duration":0.4,"motion":"static"}]')
    await frame.locator('#sv-topic').fill('Production restart test')
    await frame.locator('#sv-output').fill('outputs/production-test/final.mp4')
    await frame.locator('#sv-submit').click()
    await expect(frame.locator('#sv-message')).toContainText('结果已保存', { timeout: 60_000 })
    await expect(frame.locator('#production-result')).toContainText(
      'outputs/production-test/final.mp4'
    )
    const actual = join(workspace, 'outputs/production-test/final.mp4')
    await current.app.evaluate(({ shell }, expected) => {
      shell.openPath = async (file) => {
        if (file !== expected) {
          throw new Error('Output opening retargeted the workspace')
        }
        Reflect.set(globalThis, 'easelProductionOpened', file)
        return ''
      }
    }, actual)
    await frame.getByRole('button', { name: '打开产物 · Open output', exact: true }).click()
    await expect
      .poll(() => current.app.evaluate(() => Reflect.get(globalThis, 'easelProductionOpened')))
      .toBe(actual)
    expect(await readFile(source)).toEqual(before)
    expect((await readFile(actual)).length).toBeGreaterThan(0)
    await frame.locator('#sc-topic').fill('Script restart test')
    await frame.locator('#sc-seconds').fill('30')
    await frame
      .locator('#sc-key-points')
      .fill('Explain one concrete problem and a practical answer.')
    await frame.locator('#sc-submit').click()
    await expect(frame.locator('#sc-message')).toContainText('结果已保存')
    await expect(frame.locator('#production-prompt')).toHaveValue(/retention-scripting-guide.md/)
    await frame.locator('#sc-mode').selectOption('validate')
    await frame.locator('#sc-script-path').fill('script.md')
    await frame.locator('#sc-submit').click()
    await expect(frame.locator('#sc-message')).toContainText('校验未通过')
    await expect(frame.locator('#production-result')).toContainText('校验未通过')
    await frame.locator('#im-submit').click()
    await expect(frame.locator('#im-message')).toContainText('结果已保存')
    await expect(frame.locator('#production-result')).toContainText(/尚未验证服务访问|缺少服务配置/)
    expect(await readdir(join(workspace, 'outputs/production-records'))).toHaveLength(4)
    await current.page.screenshot({ path: testInfo.outputPath('production-results.png') })
    await session.close(current.app)
    current = await session.launch()
    await openEaselWorkshop(current.page, repo)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="production"]').click()
    await expect(frame.locator('#production-history-message')).toContainText('4 条')
    await frame
      .locator('#production-history button')
      .filter({ hasText: 'Production restart test' })
      .click()
    await expect(frame.locator('#production-result')).toContainText(
      'outputs/production-test/final.mp4'
    )
    await expect(
      frame.getByRole('button', { name: '打开产物 · Open output', exact: true })
    ).toBeVisible()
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
