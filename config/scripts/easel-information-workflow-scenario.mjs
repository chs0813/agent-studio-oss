import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const feed = 'https://huggingface.co/blog/feed.xml'
const profile = 'information-preflight'
const skills = [
  'skill-rss-aggregator',
  'skill-news-intelligence',
  'skill-trending-topics',
  'skill-trend-rider',
  'skill-ugc-discovery',
  'skill-algorithm-updates'
]
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

export const informationScenario = {
  readPersisted(workspace) {
    const receipts = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const request = (operation, fields = {}) => {
      const result = spawnSync(
        process.env.ORCA_MEDIA_PYTHON ?? 'python3',
        [
          '-S',
          resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          '--workspace',
          workspace,
          '--request',
          JSON.stringify({ operation, ...fields })
        ],
        { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }
      )
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(result.stdout).value
    }
    assert.deepEqual(request('rss.latest'), receipts.rssFetched.value)
    assert.deepEqual(request('news.latest'), receipts.newsFetched.value)
    const ideas = request('ideas.list').items
    assert.equal(ideas.length, 2)
    assert(ideas.some((idea) => idea.id === receipts.rssSaved.value.entry.id))
    assert(ideas.some((idea) => idea.id === receipts.newsSaved.value.entry.id))
    assert.equal(request('profiles.context', { name: profile }).name, profile)
    return {
      freshHostReads: 4,
      ideaCount: ideas.length,
      collectionUnchanged: true,
      profileRetained: true
    }
  },
  prepare(workspace) {
    const tasks = skills.map((name) => {
      const result = spawnSync(
        process.env.ORCA_MEDIA_PYTHON ?? 'python3',
        [
          '-S',
          resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
          '--workspace',
          workspace,
          '--request',
          JSON.stringify({
            operation: 'skills.prepare',
            name,
            input:
              '公开科技资讯采集→保存选题→业务profile→发布前准备。无UGC作品、平台政策公告或账号授权；不发布、不评论、不通知。'
          })
        ],
        { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }
      )
      assert.equal(result.status, 0, result.stderr)
      const task = JSON.parse(result.stdout).value
      assert.equal(task.kind, 'skill_task')
      writeFileSync(join(workspace, `${name}.md`), task.prompt)
      return { name, skillSha256: task.skillSha256, references: task.references }
    })
    writeFileSync(join(workspace, 'original-tasks.json'), JSON.stringify(tasks))
    writeFileSync(
      join(workspace, 'information-input.json'),
      JSON.stringify({ feed, profile, startedAt: Date.now() })
    )
  },
  prompt(workspace) {
    return [
      `在${workspace}完成原技能的公开资讯采集与发布前准备，读取original-tasks.json及六个skill-*.md全文。所有采集使用现有easel_rss/easel_news/easel_trends，业务profile用easel_profiles。`,
      '只用本会话工具和工作区文件能力；不启动Easel独立服务、另建调度器、不访问账号、不发布/评论/通知。所有实际工具返回须JSON解析并保留module/workspace/sourceHashes/value完整信封，业务字段在value。',
      `easel_profiles action=create,name="${profile}"保存profileCreated；action=select,name相同保存profileSelected。此业务profile不是ManagedAgent，不能创建Agent。`,
      `easel_rss operation=rss.settings保存rssSettings；operation=rss.fetch,urls=["${feed}"],since=0,limit=3保存rssFetched，必须真实联网。以首个实际items的id调用rss.saveIdea两次保存rssSaved/rssSavedAgain，再rss.prepare,profile="${profile}"保存rssPrepared；不可手写缓存或选题JSON。`,
      `easel_news operation=news.catalog保存newsCatalog；operation=news.fetch,sources="sspai",limit=3,deep=false保存newsFetched。首个groups[].items的实际id调用news.saveIdea两次保存newsSaved/newsSavedAgain，再news.prepare,profile="${profile}"保存newsPrepared。不得为通过验收编造来源条目、采集时间或正文。`,
      'easel_trends operation=trends.list,platforms="bilibili",limit=3保存trendsResult，尊重实际live/cached/stale/unavailable及errors。即使源失效也保存真实返回并在报告中说明；不要把失效补成实时热榜。',
      'rss.latest保存rssLatest；news.latest保存newsLatest。outputs/module-result.json保存全部上述完整信封及skillHashes（original-tasks.json的name→skillSha256）。',
      'outputs/editorial-preparation.md至少500字：真实两类采集来源/发布时间/采集时间/条目ID、两条选题的来源和业务profile、可继续创作的提纲；说明摘要未独立核验，不虚构全文或生成作品。引用实际条目标题与链接，原准备prompt作为岗位后续输入。',
      '报告明确热榜实际状态；UGC素材与使用范围未提供、最新算法/政策未验证须标待补；这些两个分支不得用模板代替事实。明确零对外发布、未授权平台账号、尚未制作图片/视频。',
      '使用现有文件能力或Python -c保存，不用heredoc或请求沙箱外执行。最终只链接outputs/module-result.json与outputs/editorial-preparation.md。'
    ].join('\n')
  },
  verify(workspace) {
    const input = JSON.parse(readFileSync(join(workspace, 'information-input.json'), 'utf8'))
    const raw = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
    assert.deepEqual(
      raw.skillHashes,
      Object.fromEntries(tasks.map((task) => [task.name, task.skillSha256]))
    )
    const result = {}
    for (const key of [
      'profileCreated',
      'profileSelected',
      'rssSettings',
      'newsCatalog',
      'rssFetched',
      'rssLatest',
      'rssSaved',
      'rssSavedAgain',
      'rssPrepared',
      'newsFetched',
      'newsLatest',
      'newsSaved',
      'newsSavedAgain',
      'newsPrepared',
      'trendsResult'
    ]) {
      const envelope = raw[key]
      assert.equal(envelope.module, 'easel.content')
      assert.equal(envelope.workspace.name, basename(workspace))
      assert(Object.keys(envelope.sourceHashes).length > 0)
      assert(envelope.value && typeof envelope.value === 'object')
      result[key] = envelope.value
    }
    assert.equal(result.rssFetched.kind, 'rss_digest')
    assert.equal(result.rssFetched.items.length, 3)
    assert.equal(result.rssFetched.sources.length, 1)
    assert.equal(result.rssFetched.sources[0].url, feed)
    assert.equal(result.rssFetched.sources[0].error, '')
    assert(result.rssFetched.updated * 1000 >= input.startedAt - 1000)
    assert.equal(result.newsFetched.kind, 'news_digest')
    const news = result.newsFetched.groups.flatMap((group) => group.items)
    assert.equal(news.length, 3)
    const rss = result.rssFetched.items[0]
    for (const [item, source] of [
      [rss, rss.sourceUrl],
      [news[0], news[0].sourceUrl]
    ]) {
      assert.equal(typeof item.id, 'string')
      assert(/^https?:\/\//.test(source))
      assert(item.fetchedAt * 1000 >= input.startedAt - 1000)
    }
    assert.equal(news[0].sourceKey, 'sspai')
    assert.equal(news[0].bodyStatus, 'not_requested')
    assert.deepEqual(result.rssLatest, result.rssFetched)
    assert.deepEqual(result.newsLatest, result.newsFetched)
    assert.deepEqual(result.rssSavedAgain, result.rssSaved)
    assert.deepEqual(result.newsSavedAgain, result.newsSaved)
    assert.equal(result.rssSaved.entry.title, rss.title)
    assert.equal(result.newsSaved.entry.title, news[0].data.title)
    for (const key of ['rssPrepared', 'newsPrepared']) {
      assert.equal(result[key].kind, 'planning_task')
      assert.equal(result[key].profile, profile)
      assert(result[key].prompt.length > 100)
    }
    const report = readFileSync(join(workspace, 'outputs/editorial-preparation.md'), 'utf8')
    assert(Buffer.byteLength(report) >= 1500)
    for (const text of [rss.title, rss.link, news[0].data.title, news[0].data.url, profile]) {
      assert(report.includes(text))
    }
    assert(/UGC/.test(report) && /待补|未提供/.test(report) && /政策|算法/.test(report))
    assert(!existsSync(join(workspace, 'outputs/_analytics/publish-log.json')))
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    for (const operation of [
      'rss.fetch',
      'rss.prepare',
      'rss.latest',
      'news.catalog',
      'news.fetch',
      'news.prepare',
      'news.latest',
      'trends.list',
      'profiles.create',
      'profiles.select'
    ]) {
      const count = calls.filter((call) => call.operation === operation).length
      if (['rss.latest', 'news.catalog', 'news.latest', 'trends.list'].includes(operation)) {
        assert(count >= 1, operation)
      } else {
        assert.equal(count, 1, operation)
      }
    }
    assert.equal(calls.filter((call) => call.operation === 'rss.saveIdea').length, 2)
    assert.equal(calls.filter((call) => call.operation === 'news.saveIdea').length, 2)
    assert(calls.every((call) => /^(rss|news|trends|profiles)\./.test(call.operation)))
    const artifact = (path) => {
      const bytes = readFileSync(join(workspace, path))
      return { path, bytes: bytes.length, sha256: sha(bytes) }
    }
    return {
      generatedSha256: sha(Buffer.from(report)),
      recipe: 'information',
      metadataPath: 'outputs/module-result.json',
      artifacts: [artifact('outputs/editorial-preparation.md')],
      sourceFeed: feed,
      newsSource: 'sspai',
      rssCount: 3,
      newsCount: 3,
      originalTaskCount: tasks.length,
      realPublicationCount: 0,
      trendsAvailability: result.trendsResult.trends.map((platform) => ({
        platform: platform.platform,
        availability: platform.availability
      })),
      ugcAuthorizationVerified: false,
      currentAlgorithmPolicyVerified: false
    }
  }
}
