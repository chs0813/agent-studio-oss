/** Real native/n8n read-only workflow over explicitly synthetic publication history. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { calendarlogScenario } from './easel-calendarlog-workflow-scenario.mjs'

const historyPath = 'outputs/_analytics/publish-log.json'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const publishlogScenario = {
  async prepare(workspace) {
    calendarlogScenario.prepare(
      workspace,
      '只读隔离合成QA历史；输入不是实际发布事实，只查询验证日期边界，禁止record、日历写入、对外发布、通知或调度。'
    )
    mkdirSync(join(workspace, 'outputs/_analytics'), { recursive: true })
    const history = {
      version: '1.0',
      fixture: 'explicit synthetic QA, no actual publication',
      entries: [
        {
          id: 41,
          platform: '小红书',
          title: '合成历史一',
          published_at: '2026-10-01T16:30:00+08:00',
          initial_metrics: { views: 100, likes: 10 }
        },
        {
          id: 42,
          platform: '小红书',
          title: '合成历史二',
          published_at: '2026-10-01T23:59:59.999999-05:00',
          initial_metrics: { views: 200, likes: 20 }
        },
        {
          id: 43,
          platform: '微博',
          title: '合成次日历史',
          published_at: '2026-10-02T00:00:00+08:00',
          initial_metrics: { views: 300, likes: 30 }
        }
      ]
    }
    const bytes = `${JSON.stringify(history, null, 2)}\n`
    writeFileSync(join(workspace, historyPath), bytes)
    writeFileSync(
      join(workspace, 'history-input.json'),
      JSON.stringify({ historyPath, sha256: sha(bytes), history }, null, 2)
    )
  },
  prompt() {
    return [
      '这是明确的合成QA历史只读验收，不是已实际发布的业务案例；没有平台授权，不对外发布。',
      '完整读取skill-content-calendar-log.md、skill-event-calendar.md、skill-publish-log.md及original-tasks.json、history-input.json，沿用原技能与共享原生工具。不要运行原独立脚本，不改任何输入或发布数据，不创建日历项。',
      'easel_publish_log和easel_calendar的参数使用operation。每次真实返回立即JSON解析为对象再保存，不要缓存未解析的MCP字符串或编造结果。',
      'easel_publish_log operation=publish-log.query,until="2026-10-01"保存untilOnly；since="2026-10-01",until="2026-10-01"保存sameDay；since="2026-10-02"保存nextDay；since="2026-10-02",until="2026-10-01"保存reversed。四次均真实调用。',
      'easel_publish_log operation=publish-log.stat,since="2026-10-01",until="2026-10-01",by="platform"保存dayStats；不加日期的by="platform"统计保存allStats，真实保留样本不足warning和原metrics。',
      'easel_calendar operation=schedule.list保存calendarList；日历应为空且不创建文件。绝不调用publish-log.record或schedule.recordPublish：这些输入只是测试历史，不能冒充真实发布回执。',
      'outputs/module-result.json保存上述七个完整返回对象和skillHashes（original-tasks.json的name→skillSha256）。',
      'outputs/publication-history-readback.md至少350字：明确合成QA与真实业务证据的区别；原数字ID与日期/时区未改；结束日全天两条、次日一条、反向范围零条；两条合成数据views=300、likes=30、原样本不足warning；日历空、真实发布零。',
      '报告还应说明schedule.recordPublish原回调可在真实已发布事实后写日历并best-effort记日志，日志失败只补日志不重复日历；本案例未执行该回调，未验证外部发布器自动接线。',
      '用现有文件能力或Python -c保存文件，不用heredoc或请求沙箱外执行。最后只链接两个outputs产物。'
    ].join('\n')
  },
  verify(workspace) {
    const input = JSON.parse(readFileSync(join(workspace, 'history-input.json'), 'utf8'))
    const bytes = readFileSync(join(workspace, historyPath))
    assert.equal(sha(bytes), input.sha256)
    assert.deepEqual(JSON.parse(bytes.toString()), input.history)
    assert.equal(input.history.fixture, 'explicit synthetic QA, no actual publication')
    const receipts = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
    assert.deepEqual(
      receipts.skillHashes,
      Object.fromEntries(tasks.map((task) => [task.name, task.skillSha256]))
    )
    const result = Object.fromEntries(
      ['untilOnly', 'sameDay', 'nextDay', 'reversed', 'dayStats', 'allStats', 'calendarList'].map(
        (key) => {
          const receipt = receipts[key]
          assert.equal(receipt.module, 'easel.content')
          assert.equal(typeof receipt.workspace.name, 'string')
          return [key, receipt.value]
        }
      )
    )
    for (const key of ['untilOnly', 'sameDay', 'nextDay', 'reversed', 'dayStats', 'allStats']) {
      assert.equal(result[key].kind, 'publish_log')
      assert.equal(result[key].datasetPath, historyPath)
      assert.equal(result[key].datasetSha256, `sha256:${input.sha256}`)
    }
    for (const key of ['untilOnly', 'sameDay']) {
      assert.equal(result[key].result.count, 2)
      assert.deepEqual(result[key].result.entries, input.history.entries.slice(0, 2).toReversed())
    }
    assert.deepEqual(result.nextDay.result.entries, input.history.entries.slice(2))
    assert.equal(result.reversed.result.count, 0)
    assert.equal(result.dayStats.result.total, 2)
    assert.equal(result.dayStats.result.metric_totals.views, 300)
    assert.equal(result.dayStats.result.metric_totals.likes, 30)
    assert.equal(result.allStats.result.total, 3)
    assert.equal(result.allStats.result.metric_totals.views, 600)
    assert(result.dayStats.result.warning)
    assert.equal(result.calendarList.kind, 'planning_items')
    assert.deepEqual(result.calendarList.items, [])
    assert(!existsSync(join(workspace, 'outputs/_schedule.json')))
    const report = readFileSync(join(workspace, 'outputs/publication-history-readback.md'), 'utf8')
    assert(Buffer.byteLength(report) >= 1000)
    assert(report.includes(result.dayStats.result.warning))
    assert(/合成/.test(report) && /未.*(回调|自动接线)/.test(report))
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(calls.filter((call) => call.operation === 'publish-log.query').length, 4)
    assert.equal(calls.filter((call) => call.operation === 'publish-log.stat').length, 2)
    assert.equal(calls.filter((call) => call.operation === 'schedule.list').length, 1)
    assert(
      !calls.some((call) =>
        ['publish-log.record', 'schedule.recordPublish'].includes(call.operation)
      )
    )
    const artifact = (path) => {
      const data = readFileSync(join(workspace, path))
      return { path, bytes: data.length, sha256: sha(data) }
    }
    return {
      generatedSha256: sha(
        readFileSync(join(workspace, 'outputs/publication-history-readback.md'))
      ),
      recipe: 'publishlog',
      artifacts: [artifact('outputs/publication-history-readback.md')],
      metadataPath: 'outputs/module-result.json',
      fixtureHistory: true,
      realPublicationCount: 0,
      historyPath,
      historySha256: `sha256:${input.sha256}`,
      historyUnchanged: true,
      calendarFileCreated: false,
      successCallbackExecuted: false,
      externalPublisherAutowiringTested: false
    }
  }
}
