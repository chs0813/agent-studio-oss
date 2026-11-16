import { createServer } from 'node:http'
import { join } from 'node:path'
import { readFile, realpath } from 'node:fs/promises'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test('reads RSS and Atom, saves a source-backed idea, exports and restarts in the hidden workshop', async ({
  testRepoPath
}, testInfo) => {
  const responses = {
    '/rss':
      '<rss version="2.0"><channel><title>Research RSS</title><item><title>AI research</title><link>https://story.example/research</link><description>Source-backed research summary</description><pubDate>Fri, 01 Jan 2099 10:00:00 +0000</pubDate></item></channel></rss>',
    '/atom':
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Blog</title><entry><title>Agent research</title><link href="https://story.example/agent"/><summary>Agent source summary</summary></entry></feed>'
  }
  const server = createServer((request, response) => {
    const raw =
      request.url === '/rss'
        ? responses['/rss']
        : request.url === '/atom'
          ? responses['/atom']
          : null
    response.writeHead(raw ? 200 : 503)
    response.end(raw ?? 'Unavailable')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Feed fixture failed to listen')
  }
  const base = `http://127.0.0.1:${address.port}`
  const session = createRestartSession(testInfo, { ORCA_BACKGROUND_LAUNCH: '1' })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(session.userDataDir, 'workspace')
  )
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
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="rss"]').click()
    await expect(frame.locator('#rss-status')).toContainText('Done')
    await frame.locator('#rss-urls').fill(`${base}/rss\n${base}/atom\n${base}/failed`)
    await frame.locator('#rss-keyword').fill('AI,Agent')
    await frame.locator('#rss-since').fill('7')
    await frame.locator('#rss-fetch').click()
    await expect(frame.locator('#rss-status')).toContainText('Done', { timeout: 30_000 })
    await expect(frame.locator('#rss-items article')).toHaveCount(2)
    await expect(frame.locator('#rss-sources')).toContainText('HTTP Error 503')
    const first = frame.locator('#rss-items article').first()
    await first.getByRole('link').filter({ hasText: '订阅来源 · Feed' }).click()
    await expect
      .poll(() =>
        current.app.evaluate(({ shell }) => {
          const raw: unknown = Reflect.get(shell, 'easelTestSources')
          return Array.isArray(raw) ? raw.filter((url: unknown) => typeof url === 'string') : []
        })
      )
      .toEqual([`${base}/rss`])
    await first.getByRole('button', { name: '保存选题 · Save idea', exact: true }).click()
    await expect(first.getByRole('button', { name: '已保存 · Saved', exact: true })).toBeEnabled()
    await first.getByRole('button', { name: '已保存 · Saved', exact: true }).click()
    await expect(frame.locator('#rss-status')).toContainText('Done')
    await frame.locator('#rss-export-md').click()
    await expect(frame.locator('#rss-export-path')).toContainText('outputs/资讯简报/digest-')
    const exported = (await frame.locator('#rss-export-path').innerText()).split('Exported: ')[1]
    expect(await readFile(join(repoPath, exported), 'utf8')).toContain(
      'https://story.example/research'
    )
    await current.page.screenshot({ path: testInfo.outputPath('easel-rss.png') })
    const snapshotPath = join(repoPath, '.easel-studio/rss-latest.json')
    const before = await readFile(snapshotPath, 'utf8')
    await frame.locator('#rss-urls').fill(`${base}/failed`)
    await frame.locator('#rss-fetch').click()
    await expect(frame.locator('#rss-status')).toContainText('previous digest was preserved', {
      timeout: 30_000
    })
    expect(await readFile(snapshotPath, 'utf8')).toBe(before)
    await frame.locator('#rss-urls').fill(`${base}/rss\n${base}/atom`)
    await frame.locator('#rss-save').click()
    await expect(frame.locator('#rss-status')).toContainText('Done')
    await session.close(current.app)
    current = await session.launch()
    await openEaselWorkshop(current.page, repoPath)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="rss"]').click()
    await expect(frame.locator('#rss-status')).toContainText('Done')
    await expect(frame.locator('#rss-urls')).toHaveValue(`${base}/rss\n${base}/atom`)
    await expect(frame.locator('#rss-items article')).toHaveCount(2)
    const ideas = JSON.parse(await readFile(join(repoPath, 'outputs/_ideas.json'), 'utf8'))
    expect(ideas).toHaveLength(1)
    expect(ideas[0].source).toBe('https://story.example/research')
    expect(ideas[0].note).toContain(`${base}/rss`)
    expect(
      await current.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
  } finally {
    await session.close(current.app)
    await session.dispose()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
