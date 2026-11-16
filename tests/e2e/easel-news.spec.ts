import { join, resolve } from 'node:path'
import { readFile, realpath } from 'node:fs/promises'
import { runProcess } from '../../src/shared/child-process/run-process'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test('shows original research provenance, saves an idea, exports and restarts in the hidden workshop', async ({
  testRepoPath
}, testInfo) => {
  const session = createRestartSession(testInfo, { ORCA_BACKGROUND_LAUNCH: '1' })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(session.userDataDir, 'workspace')
  )
  const seed = await runProcess({
    program: 'python3',
    args: [
      '-B',
      '-S',
      '-c',
      `
import json,sys
from pathlib import Path
sys.path.insert(0,sys.argv[1])
from content_paths import ContentPaths,atomic_json
from content_news import identifier,file
paths=ContentPaths(Path(sys.argv[2]))
data={'title':'AI original research','source':'少数派','url':'https://story.example/article','time':'2099','summary':'Source summary','smart_fill':True,'content':'Prior page text, unverified'}
item={'id':identifier(data),'data':data,'sourceKey':'sspai','sourceUrl':'https://sspai.com/feed','resolvedUrl':'https://sspai.com/feed','fetchedAt':1000,'bodyStatus':'stale','bodyError':'HTTP 503','bodyFetchedAt':900,'bodySourceUrl':'https://story.example/article'}
atomic_json(file(paths),{'kind':'news_digest','updated':1000,'mode':'sources','query':{'sources':'sspai','keyword':'AI','limit':10,'deep':True,'briefingProfile':'creator'},'groups':[{'name':'资讯','enrich':True,'items':[item]}],'sources':[{'sourceKey':'sspai','matchedItems':1,'url':'https://sspai.com/feed','resolvedUrl':'https://sspai.com/feed','fetchedAt':1000,'error':''}]})
`,
      resolve('resources/plugins/launch/agent-studio.easel/modules'),
      repoPath
    ]
  })
  expect(seed.code).toBe(0)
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
    await frame.locator('[data-tab="news"]').click()
    await expect(frame.locator('#news-status')).toContainText('Done')
    await expect(frame.locator('#news-selection input')).toHaveCount(11)
    await expect(frame.locator('#news-profile option')).toHaveCount(5)
    await expect(frame.locator('#news-groups')).toContainText('outside the keyword filter')
    await expect(frame.locator('#news-groups')).toContainText('showing prior text')
    const row = frame.locator('#news-groups article').first()
    await row.getByRole('link').filter({ hasText: '来源 · Source' }).click()
    await expect
      .poll(() =>
        current.app.evaluate(({ shell }) => {
          const raw: unknown = Reflect.get(shell, 'easelTestSources')
          return Array.isArray(raw) ? raw.filter((url: unknown) => typeof url === 'string') : []
        })
      )
      .toEqual(['https://sspai.com/feed'])
    await row.getByRole('button', { name: '保存选题 · Save idea', exact: true }).click()
    await expect(row.getByRole('button', { name: '已保存 · Saved', exact: true })).toBeEnabled()
    await row.getByRole('button', { name: '已保存 · Saved', exact: true }).click()
    await expect(frame.locator('#news-status')).toContainText('Done')
    await frame.locator('#news-export').click()
    await expect(frame.locator('#news-export-path')).toContainText('research_provenance.json')
    await frame.locator('#news-mode').selectOption('briefing')
    await expect(frame.locator('#news-limit')).toBeDisabled()
    await expect(frame.locator('#news-profile')).toBeEnabled()
    await current.page.screenshot({ path: testInfo.outputPath('easel-news.png') })
    await session.close(current.app)
    current = await session.launch()
    await openEaselWorkshop(current.page, repoPath)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="news"]').click()
    await expect(frame.locator('#news-status')).toContainText('Done')
    await expect(frame.locator('#news-groups')).toContainText('AI original research')
    const ideas = JSON.parse(await readFile(join(repoPath, 'outputs/_ideas.json'), 'utf8'))
    expect(ideas).toHaveLength(1)
    expect(ideas[0].source).toBe('https://story.example/article')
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
