import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { informationScenario } from './easel-information-workflow-scenario.mjs'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('verifies the actual envelope and artifact contract, rejecting flattened values or absent host calls', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-information-protocol-'))
  informationScenario.prepare(workspace)
  const input = JSON.parse(readFileSync(join(workspace, 'information-input.json'), 'utf8'))
  const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
  expect(tasks).toHaveLength(6)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const header = await content.execute({ operation: 'rss.settings' })
  expect(header.workspace).toEqual({ name: basename(workspace) })
  const now = Math.ceil(input.startedAt / 1000)
  // Explicit protocol fixture; no network ingestion or live Agent is claimed by this test.
  const rss = {
    id: 'rss-qa',
    title: 'RSS QA',
    link: 'https://example.org/rss-qa',
    sourceUrl: input.feed,
    fetchedAt: now
  }
  const news = {
    id: 'news-qa',
    data: { title: 'News QA', url: 'https://example.org/news-qa' },
    sourceUrl: 'https://sspai.com/feed',
    sourceKey: 'sspai',
    bodyStatus: 'not_requested',
    fetchedAt: now
  }
  const rssFetched = {
    kind: 'rss_digest',
    updated: now,
    items: [rss, rss, rss],
    sources: [{ url: input.feed, error: '' }]
  }
  const newsFetched = { kind: 'news_digest', groups: [{ items: [news, news, news] }] }
  const saved = (title: string) => ({ kind: 'planning_item', entry: { title } })
  const prepared = { kind: 'planning_task', profile: input.profile, prompt: 'QA'.repeat(100) }
  const values = {
    profileCreated: {},
    profileSelected: {},
    rssSettings: {},
    newsCatalog: {},
    rssFetched,
    rssLatest: rssFetched,
    rssSaved: saved(rss.title),
    rssSavedAgain: saved(rss.title),
    rssPrepared: prepared,
    newsFetched,
    newsLatest: newsFetched,
    newsSaved: saved(news.data.title),
    newsSavedAgain: saved(news.data.title),
    newsPrepared: prepared,
    trendsResult: { trends: [{ platform: 'bilibili', availability: 'unavailable' }] }
  }
  const receipts = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      {
        ...header,
        value
      }
    ])
  )
  const result = {
    ...receipts,
    profileSelectionExecution: { fixture: 'explicit auxiliary QA metadata' },
    skillHashes: Object.fromEntries(tasks.map((task) => [task.name, task.skillSha256]))
  }
  const operations = [
    'profiles.create',
    'profiles.select',
    'rss.settings',
    'rss.fetch',
    'rss.saveIdea',
    'rss.saveIdea',
    'rss.prepare',
    'news.catalog',
    'news.fetch',
    'news.saveIdea',
    'news.saveIdea',
    'news.prepare',
    'trends.list',
    'rss.latest',
    'rss.latest',
    'news.latest'
  ]
  mkdirSync(join(workspace, 'outputs'), { recursive: true })
  const metadata = join(workspace, 'outputs/module-result.json')
  const trace = join(workspace, 'easel-host-tools.jsonl')
  writeFileSync(metadata, JSON.stringify(result))
  writeFileSync(trace, operations.map((operation) => JSON.stringify({ operation })).join('\n'))
  writeFileSync(
    join(workspace, 'outputs/editorial-preparation.md'),
    `${rss.title} ${rss.link} ${news.data.title} ${news.data.url} ${input.profile}\nUGC未提供，政策待补\n${'QA protocol only. '.repeat(100)}`
  )
  expect(
    easelRecipeScenarioEvidenceSchema.parse(informationScenario.verify(workspace))
  ).toMatchObject({
    rssCount: 3,
    newsCount: 3,
    realPublicationCount: 0,
    ugcAuthorizationVerified: false
  })
  writeFileSync(metadata, JSON.stringify({ ...result, rssFetched }))
  expect(() => informationScenario.verify(workspace)).toThrow()
  writeFileSync(metadata, JSON.stringify(result))
  writeFileSync(
    trace,
    operations
      .filter((operation) => operation !== 'rss.fetch')
      .map((operation) => JSON.stringify({ operation }))
      .join('\n')
  )
  expect(() => informationScenario.verify(workspace)).toThrow('rss.fetch')
})
