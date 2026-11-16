import { join } from 'node:path'
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

const sources = {
  weibo: 'https://60s.viki.moe/v2/weibo',
  douyin: 'https://60s.viki.moe/v2/douyin',
  zhihu: 'https://60s.viki.moe/v2/zhihu',
  bilibili: 'https://60s.viki.moe/v2/bili',
  baidu: 'https://60s.viki.moe/v2/baidu/hot',
  toutiao: 'https://60s.viki.moe/v2/toutiao'
}
test('reads original-provider cache, selects topics, saves one source-backed idea and restarts in the hidden workshop', async ({
  testRepoPath
}, testInfo) => {
  const session = createRestartSession(testInfo, { ORCA_BACKGROUND_LAUNCH: '1' })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(session.userDataDir, 'workspace')
  )
  const fetchedAt = Math.floor(Date.now() / 1000)
  const cache = Object.fromEntries(
    Object.entries(sources).map(([platform, sourceUrl]) => [
      platform,
      {
        sourceUrl,
        fetchedAt,
        items: [
          { title: `${platform}原热点`, hot: '123', url: `https://example.com/${platform}` },
          { title: `${platform}第二条`, hot: '45', url: '' }
        ]
      }
    ])
  )
  await mkdir(join(repoPath, '.easel-studio'), { recursive: true })
  const cachePath = join(repoPath, '.easel-studio/trends-cache.json')
  await writeFile(cachePath, JSON.stringify(cache))
  const before = await readFile(cachePath, 'utf8')
  let current = await session.launch()
  try {
    expect(await openEaselWorkshop(current.page, repoPath)).toBe(await realpath(repoPath))
    await current.app.evaluate(({ shell }) => {
      const urls: string[] = []
      Object.defineProperty(shell, 'easelTestSources', { value: urls })
      shell.openExternal = async (url) => {
        urls.push(url)
      }
    })
    const openedSources = () =>
      current.app.evaluate(({ shell }) => {
        const raw: unknown = Reflect.get(shell, 'easelTestSources')
        return Array.isArray(raw) ? raw.filter((url: unknown) => typeof url === 'string') : []
      })
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="trends"]').click()
    await expect(frame.locator('#trends-status')).toContainText('Done')
    await expect(frame.locator('#trends-groups > section')).toHaveCount(3)
    const weibo = frame.locator('#trends-groups [data-platform="weibo"]')
    await expect(weibo).toContainText('Recent cache')
    await expect(weibo).toContainText(sources.weibo)
    await expect(weibo.locator('article')).toHaveCount(2)
    await weibo
      .getByRole('link', { name: `热榜来源 · Hot-list source: ${sources.weibo}`, exact: true })
      .click()
    await expect.poll(openedSources).toEqual([sources.weibo])
    await weibo
      .locator('article')
      .first()
      .getByRole('link', { name: 'https://example.com/weibo', exact: true })
      .click()
    await expect.poll(openedSources).toEqual([sources.weibo, 'https://example.com/weibo'])
    const save = weibo
      .locator('article')
      .first()
      .getByRole('button', { name: '保存选题 · Save idea', exact: true })
    await save.click()
    await expect(
      weibo.locator('article').first().getByRole('button', { name: '已保存 · Saved', exact: true })
    ).toBeEnabled()
    await weibo
      .locator('article')
      .first()
      .getByRole('button', { name: '已保存 · Saved', exact: true })
      .click()
    await expect(frame.locator('#trends-status')).toContainText('Done')
    await frame.locator('#trends-limit').fill('1')
    await frame.locator('#trends-refresh').click()
    await expect(weibo.locator('article')).toHaveCount(1)
    await frame.locator('#trends-baidu').check()
    await expect(frame.locator('#trends-groups > section')).toHaveCount(4)
    await current.page.screenshot({ path: testInfo.outputPath('easel-trends.png') })
    await frame.locator('[data-tab="planning"]').click()
    await expect(frame.locator('#planning-items')).toContainText('weibo原热点')
    let ideas = JSON.parse(await readFile(join(repoPath, 'outputs/_ideas.json'), 'utf8'))
    expect(ideas).toHaveLength(1)
    expect(ideas[0].source).toBe('https://example.com/weibo')
    expect(ideas[0].note).toContain(sources.weibo)
    expect(ideas[0].note).toContain(String(fetchedAt))
    const id = ideas[0].id
    expect(await readFile(cachePath, 'utf8')).toBe(before)
    await session.close(current.app)
    current = await session.launch()
    await openEaselWorkshop(current.page, repoPath)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="trends"]').click()
    await expect(frame.locator('#trends-status')).toContainText('Done')
    await expect(frame.locator('#trends-groups')).toContainText('weibo原热点')
    await frame.locator('#trends-weibo').uncheck()
    await frame.locator('#trends-douyin').uncheck()
    await frame.locator('#trends-zhihu').uncheck()
    await expect(frame.locator('#trends-groups > section')).toHaveCount(0)
    await expect(frame.locator('#trends-updated')).toBeEmpty()
    ideas = JSON.parse(await readFile(join(repoPath, 'outputs/_ideas.json'), 'utf8'))
    expect(ideas).toHaveLength(1)
    expect(ideas[0].id).toBe(id)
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
