import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const skills = ['skill-content-calendar-log', 'skill-event-calendar', 'skill-publish-log']
export const calendarlogScenario = {
  name: 'calendarlog',
  prepare(
    workspace,
    input = '隔离验收：摄影课程的内容/活动日历；未提供已发生发布，保持发布记录为空，不发布、不通知、不注册调度。原模板数据不证明官方放假安排。'
  ) {
    const dateAfter = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
    writeFileSync(
      join(workspace, 'calendar-input.json'),
      JSON.stringify({
        year: new Date().getUTCFullYear(),
        firstDate: dateAfter(7),
        secondDate: dateAfter(8),
        eventDate: dateAfter(9)
      })
    )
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
            input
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
  },
  prompt(workspace) {
    const window = JSON.parse(readFileSync(join(workspace, 'calendar-input.json'), 'utf8'))
    return [
      `工作区 ${workspace}，读取三个skill-content-calendar-log.md/skill-event-calendar.md/skill-publish-log.md完整原任务。`,
      '虚构摄影课内部准备；使用原生easel_calendar/easel_publish_log与同一数据owner，不手改JSON/独立脚本/其他存储，不改Agent身份/模型/配置，不发布/授权/通知/调度。',
      '工具输入是operation（不是action）。MCP content.text可能是JSON字符串，逐层解析成功value到带kind的领域值，每次立即把实际返回值追加到outputs/module-result.json；不缓存undefined/null或凭历史重建。',
      `原easel_calendar：schedule.create两项，title="隔离摄影课程准备",date="${window.firstDate}",platform="小红书",status="draft",note="用户口述的隔离测试准备，不是实际发布"；第二title="隔离三脚架讲解准备",date="${window.secondDate}",platform="微博",status="draft"。保存draftFirst/draftSecond。`,
      'schedule.get读取第一草稿，保存draftRead；再schedule.update用原id和完整字段（保留原date/platform/status/title等），只把note更新为"用户口述的隔离测试准备；待授权确认，不是实际发布"，保存draftUpdated。不得把草稿设成published或scheduled。',
      `schedule.seedHolidays year=${window.year}调用两次，保存seedFirst/seedSecond；第二added必须0。农历使用实际原脚本，真实返回lunar_source/lunar_skipped，不估日期，也不声称官方假期时长或政策已确认。`,
      `schedule.importEvents events=[{title:"隔离摄影课程筹备日",date:"${window.eventDate}",event_type:"内部筹备",note:"用户口述的隔离测试计划，不是官方活动"}]调用两次，保存importFirst/importSecond，新增1再0。`,
      `schedule.list itemKind="content"保存contentList，schedule.list itemKind="event",since="${window.eventDate}",until="${window.eventDate}"保存eventList；schedule.upcoming days=30保存upcoming；schedule.context days=30保存contextResult。`,
      '没有任何已有发布资料：easel_publish_log publish-log.query及publish-log.stat by="platform"保存queryResult/statResult，count/total必须0，保留原warning。绝不调用record、创造已发布事件或写空历史文件来冒充业务。',
      'outputs/module-result.json保存以上所有实际返回和skillHashes（original-tasks.json的name→skillSha256）；不删原回执字段。',
      'outputs/calendar-readback.json只保存实际contentList/eventList/upcoming/contextResult/queryResult/statResult，不手工编造新统计。',
      'outputs/calendar-preparation.md至少350字：两平台草稿与内部筹备节点、已完成和待确认步骤、节日来源/重复幂等结果、实际查询依据、明确没有已发布记录以及样本不足warning。不把模板节点当成真实官方假期安排。',
      'outputs/publication-history-status.md至少200字：实际零发布记录与原查询/统计结果、不得把计划当发布、以后有用户报告或真实成功回执再记入同一owner，指出publisher自动联动尚未在本案例执行。',
      '用Python -c或现有写文件能力保存工作区报告；不使用heredoc或请求沙箱外执行。最后只链接上述四份outputs文件；内部可变_schedule不注册为交付。'
    ].join('\n')
  },
  verify(workspace) {
    const window = JSON.parse(readFileSync(join(workspace, 'calendar-input.json'), 'utf8'))
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
    assert.deepEqual(
      result.skillHashes,
      Object.fromEntries(tasks.map((task) => [task.name, task.skillSha256]))
    )
    const rows = JSON.parse(readFileSync(join(workspace, 'outputs/_schedule.json'), 'utf8'))
    assert(rows.every((row) => row.status !== 'published'))
    const content = rows.filter((row) => row.kind === 'content')
    assert.equal(content.length, 2)
    assert(content.every((row) => row.status === 'draft'))
    assert.deepEqual(
      rows.find((row) => row.id === result.draftUpdated.entry.id),
      result.draftUpdated.entry
    )
    assert.equal(result.draftFirst.entry.id, result.draftRead.entry.id)
    assert.deepEqual(result.draftFirst.entry, result.draftRead.entry)
    const { note: originalNote, ...originalDraft } = result.draftRead.entry
    const { note: updatedNote, ...updatedDraft } = result.draftUpdated.entry
    assert(originalNote && updatedNote)
    assert.deepEqual(originalDraft, updatedDraft)
    assert.equal(result.draftFirst.entry.date, window.firstDate)
    assert.equal(result.draftSecond.entry.date, window.secondDate)
    assert.equal(result.draftFirst.entry.id, result.draftUpdated.entry.id)
    assert.equal(
      result.draftSecond.entry.id,
      content.find((row) => row.title === '隔离三脚架讲解准备').id
    )
    assert(result.draftUpdated.entry.note.includes('待授权确认'))
    assert(result.seedFirst.result.added > 0)
    assert.equal(result.seedSecond.result.added, 0)
    assert.equal(result.seedFirst.result.year, window.year)
    assert.equal(result.seedFirst.result.total, result.seedSecond.result.total)
    assert.equal(result.seedSecond.result.total + 1, rows.length)
    assert(!result.seedFirst.result.lunar_skipped?.length)
    assert(rows.some((row) => row.title === '中秋节'))
    assert.equal(result.importFirst.result.added, 1)
    assert.equal(result.importSecond.result.added, 0)
    assert.equal(rows.filter((row) => row.title === '隔离摄影课程筹备日').length, 1)
    assert.equal(result.contentList.items.length, 2)
    for (const row of content) {
      assert.deepEqual(
        result.contentList.items.find((item) => item.id === row.id),
        row
      )
    }
    assert(result.eventList.items.some((row) => row.title === '隔离摄影课程筹备日'))
    assert(result.upcoming.items.some((row) => row.id === result.draftUpdated.entry.id))
    for (const row of result.upcoming.items) {
      // The shared response supplies missing source/url defaults; storage retains original fields.
      assert.deepEqual({ source: '', url: '', ...rows.find((item) => item.id === row.id) }, row)
    }
    assert.equal(result.contextResult.kind, 'planning_context')
    assert(result.contextResult.summary)
    assert.equal(result.queryResult.result.count, 0)
    assert.equal(result.statResult.result.total, 0)
    assert(result.statResult.result.warning)
    assert.equal(result.queryResult.datasetSha256, null)
    for (const path of ['outputs/_analytics/publish-log.json', 'outputs/publish-log.json']) {
      assert(!existsSync(join(workspace, path)))
    }
    const readback = JSON.parse(
      readFileSync(join(workspace, 'outputs/calendar-readback.json'), 'utf8')
    )
    for (const key of [
      'contentList',
      'eventList',
      'upcoming',
      'contextResult',
      'queryResult',
      'statResult'
    ]) {
      assert.deepEqual(readback[key], result[key])
    }
    const plan = readFileSync(join(workspace, 'outputs/calendar-preparation.md'), 'utf8')
    assert(
      plan.length >= 350 && plan.includes('草稿') && plan.includes('待') && plan.includes('发布')
    )
    const history = readFileSync(join(workspace, 'outputs/publication-history-status.md'), 'utf8')
    assert(
      history.length >= 200 &&
        history.includes('发布') &&
        history.includes(result.statResult.result.warning)
    )
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(calls.filter((call) => call.operation === 'schedule.seedHolidays').length, 2)
    assert.equal(calls.filter((call) => call.operation === 'schedule.importEvents').length, 2)
    assert(calls.some((call) => call.operation === 'publish-log.stat'))
    assert(!calls.some((call) => call.operation === 'publish-log.record'))
    return {
      generatedSha256: sha(join(workspace, 'outputs/calendar-preparation.md')),
      recipe: 'calendarlog',
      artifacts: [
        'outputs/calendar-preparation.md',
        'outputs/publication-history-status.md',
        'outputs/calendar-readback.json'
      ].map((path) => ({ path, sha256: sha(join(workspace, path)) })),
      metadataPath: 'outputs/module-result.json',
      originalSkillHashes: result.skillHashes,
      scheduleSha256: sha(join(workspace, 'outputs/_schedule.json')),
      originalDrafts: 2,
      inputDates: window,
      seedIdempotent: true,
      eventImportIdempotent: true,
      publishedRecords: 0,
      publisherAutorecordTested: false,
      externalPublished: false
    }
  }
}
