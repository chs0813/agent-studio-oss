import { afterEach, expect, it } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { calendarlogScenario } from './easel-calendarlog-workflow-scenario.mjs'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import {
  parseEaselCalendarNativeRequest,
  parseEaselPublishLogNativeRequest
} from '../../src/main/media/easel-calendar-log-native-tools'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('checks real shared calendar and empty original history values before natural role acceptance', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-calendar-log-protocol-'))
  calendarlogScenario.prepare(workspace)
  const window = JSON.parse(readFileSync(join(workspace, 'calendar-input.json'), 'utf8'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const call = async (operation: string, fields: object = {}) => {
    const input = { operation, ...fields }
    const request = operation.startsWith('publish-log.')
      ? parseEaselPublishLogNativeRequest(input)
      : parseEaselCalendarNativeRequest(input)
    const result = await content.execute(request)
    appendFileSync(join(workspace, 'easel-host-tools.jsonl'), `${JSON.stringify({ operation })}\n`)
    return result.value
  }
  const first = {
    title: '隔离摄影课程准备',
    date: window.firstDate,
    platform: '小红书',
    status: 'draft',
    note: '隔离测试准备，不是实际发布'
  }
  const draftFirst = await call('schedule.create', first)
  const draftSecond = await call('schedule.create', {
    title: '隔离三脚架讲解准备',
    date: window.secondDate,
    platform: '微博',
    status: 'draft'
  })
  if (draftFirst.kind !== 'planning_item') {
    throw new Error('Original schedule entry required')
  }
  const draftRead = await call('schedule.get', { id: draftFirst.entry.id })
  const draftUpdated = await call('schedule.update', {
    ...first,
    id: draftFirst.entry.id,
    note: '隔离测试准备；待授权确认，不是实际发布'
  })
  const seedFirst = await call('schedule.seedHolidays', { year: window.year })
  const seedSecond = await call('schedule.seedHolidays', { year: window.year })
  const events = [
    {
      title: '隔离摄影课程筹备日',
      date: window.eventDate,
      event_type: '内部筹备',
      note: '协议测试'
    }
  ]
  const importFirst = await call('schedule.importEvents', { events })
  const importSecond = await call('schedule.importEvents', { events })
  const contentList = await call('schedule.list', { itemKind: 'content' })
  const eventList = await call('schedule.list', {
    itemKind: 'event',
    since: window.eventDate,
    until: window.eventDate
  })
  const upcoming = await call('schedule.upcoming', { days: 30 })
  const contextResult = await call('schedule.context', { days: 30 })
  const queryResult = await call('publish-log.query')
  const statResult = await call('publish-log.stat', { by: 'platform' })
  if (statResult.kind !== 'publish_log' || typeof statResult.result.warning !== 'string') {
    throw new Error('Original empty-data warning required')
  }
  const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
  const skillHashes: Record<string, string> = {}
  for (const task of tasks) {
    skillHashes[task.name] = task.skillSha256
  }
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      draftFirst,
      draftSecond,
      draftRead,
      draftUpdated,
      seedFirst,
      seedSecond,
      importFirst,
      importSecond,
      contentList,
      eventList,
      upcoming,
      contextResult,
      queryResult,
      statResult,
      skillHashes
    })
  )
  writeFileSync(
    join(workspace, 'outputs/calendar-readback.json'),
    JSON.stringify({ contentList, eventList, upcoming, contextResult, queryResult, statResult })
  )
  writeFileSync(
    join(workspace, 'outputs/calendar-preparation.md'),
    '协议测试：草稿与内部活动待确认，未发生发布，不是自然岗位证据。'.repeat(20)
  )
  writeFileSync(
    join(workspace, 'outputs/publication-history-status.md'),
    `${'协议测试：没有已发布资料，未对外发布，非自然岗位证据。'.repeat(12)}\n${statResult.result.warning}`
  )
  expect(calendarlogScenario.verify(workspace)).toMatchObject({
    originalDrafts: 2,
    publishedRecords: 0,
    publisherAutorecordTested: false
  })
  const file = join(workspace, 'outputs/_schedule.json')
  const rows = JSON.parse(readFileSync(file, 'utf8'))
  rows[0].status = 'published'
  writeFileSync(file, JSON.stringify(rows))
  expect(() => calendarlogScenario.verify(workspace)).toThrow()
})
