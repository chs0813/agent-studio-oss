import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import {
  parseEaselCalendarNativeRequest,
  parseEaselPublishLogNativeRequest
} from './easel-calendar-log-native-tools'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('uses actual original helpers through native schema, shared host, and three original skill tasks', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-calendar-log-host-'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const calendar = (value: unknown) => content.execute(parseEaselCalendarNativeRequest(value))
  const log = (value: unknown) => content.execute(parseEaselPublishLogNativeRequest(value))
  const event = { title: '摄影筹备', date: '2026-11-02', note: '协议测试，不是自然岗位证据' }
  await calendar({ operation: 'schedule.importEvents', events: [event] })
  expect(
    (await calendar({ operation: 'schedule.importEvents', events: [event] })).value
  ).toMatchObject({ kind: 'calendar_update', result: { added: 0 } })
  expect(
    (await calendar({ operation: 'schedule.upcoming', days: 365, itemKind: 'event' })).value
  ).toMatchObject({ kind: 'planning_items' })
  await calendar({ operation: 'schedule.seedHolidays', year: 2026 })
  const schedule = readFileSync(join(workspace, 'outputs/_schedule.json'))
  const record = await log({
    operation: 'publish-log.record',
    platform: '小红书',
    title: '摄影历史',
    published_at: '2026-10-01 10:00',
    likes: 7,
    sourceDescription: '显式合成的协议测试历史，未实际发布'
  })
  expect(record.value).toMatchObject({ kind: 'publish_log', result: { id: 1 } })
  expect((await log({ operation: 'publish-log.stat', by: 'platform' })).value).toMatchObject({
    kind: 'publish_log',
    result: { total: 1, metric_totals: { likes: 7 } }
  })
  expect(readFileSync(join(workspace, 'outputs/_schedule.json'))).toEqual(schedule)
  for (const name of ['skill-content-calendar-log', 'skill-event-calendar', 'skill-publish-log']) {
    const result = await content.execute({
      operation: 'skills.prepare',
      name,
      input: '协议检查：无已有真实发布，不作为自然岗位证据。'
    })
    if (result.value.kind !== 'skill_task') {
      throw new Error('Original skill task required')
    }
    expect(result.value.references.length).toBeGreaterThan(0)
    expect(result.value.prompt).toContain('easel_calendar')
    expect(result.value.prompt).toContain('easel_publish_log')
    expect(result.value.prompt).toContain('没有已有发布资料就query/stat读空')
  }
})
it('runs the original success callback and reports a failed log without undoing or duplicating the calendar', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-publication-callback-host-'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const calendar = (value: unknown) => content.execute(parseEaselCalendarNativeRequest(value))
  const log = (value: unknown) => content.execute(parseEaselPublishLogNativeRequest(value))
  const draft = await calendar({
    operation: 'schedule.create',
    title: '协议测试的原有草稿',
    date: '2026-10-15'
  })
  const callback = {
    operation: 'schedule.recordPublish',
    platform: 'xiaohongshu',
    title: '--literal callback title',
    sourceDescription: '显式合成的隔离协议测试；没有真实发布',
    url: 'https://example.invalid/fixture',
    source: 'publish-page'
  }
  expect((await calendar(callback)).value).toMatchObject({
    kind: 'calendar_update',
    operation: 'schedule.recordPublish',
    result: {
      ok: true,
      skipped: false,
      entry: { platform: '小红书', status: 'published', title: callback.title },
      publicationLog: { status: 'recorded', receipt: { result: { id: 1 } } }
    }
  })
  const history = join(workspace, 'outputs/_analytics/publish-log.json')
  expect((await log({ operation: 'publish-log.query', keyword: '--literal' })).value).toMatchObject(
    {
      result: { count: 1 }
    }
  )
  writeFileSync(history, '{malformed test history')
  expect((await calendar(callback)).value).toMatchObject({
    result: { ok: true, publicationLog: { status: 'failed' } }
  })
  expect(readFileSync(history, 'utf8')).toBe('{malformed test history')
  const rows = JSON.parse(readFileSync(join(workspace, 'outputs/_schedule.json'), 'utf8'))
  expect(rows).toHaveLength(3)
  expect(draft.value.kind).toBe('planning_item')
  if (draft.value.kind !== 'planning_item') {
    throw new Error('Original draft required')
  }
  expect(rows[0]).toEqual(draft.value.entry)
})
it('queries the entire ending calendar date through the native host without rewriting history', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-log-end-day-host-'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const log = (value: unknown) => content.execute(parseEaselPublishLogNativeRequest(value))
  for (const published_at of [
    '2026-10-01 16:30',
    '2026-10-01T23:59:59.999999',
    '2026-10-02T00:00:00'
  ]) {
    await log({
      operation: 'publish-log.record',
      title: '合成的日期边界历史',
      platform: '微博',
      sourceDescription: '显式合成的隔离协议测试；没有真实发布',
      published_at
    })
  }
  const history = join(workspace, 'outputs/_analytics/publish-log.json')
  const original = readFileSync(history)
  const filters = { since: '2026-10-01', until: '2026-10-01' }
  expect((await log({ operation: 'publish-log.query', ...filters })).value).toMatchObject({
    result: { count: 2 }
  })
  expect((await log({ operation: 'publish-log.stat', ...filters })).value).toMatchObject({
    result: { total: 2 }
  })
  expect(readFileSync(history)).toEqual(original)
})
it.each([
  { operation: 'schedule.importEvents', events: [{ title: 'x', date: '2026-02-30' }] },
  { operation: 'schedule.seedHolidays', year: 1800 },
  { operation: 'schedule.upcoming', days: 14, managedAgentId: 'override' },
  { operation: 'schedule.delete', id: 'x' },
  { operation: 'schedule.recordPublish', platform: '小红书', title: 'x' },
  {
    operation: 'schedule.recordPublish',
    platform: '小红书',
    title: 'x',
    sourceDescription: 'x',
    forwardLog: 'false'
  },
  {
    operation: 'schedule.recordPublish',
    platform: '小红书',
    title: 'x',
    sourceDescription: 'x',
    source: 'override'
  },
  {
    operation: 'schedule.recordPublish',
    platform: '小红书',
    title: 'x',
    sourceDescription: 'x',
    workspace: '/outside'
  }
])('rejects invalid or unsupported native calendar input %j', (value) => {
  expect(() => parseEaselCalendarNativeRequest(value)).toThrow()
})
it.each([
  { operation: 'publish-log.record', title: 'x', platform: '小红书' },
  {
    operation: 'publish-log.record',
    title: 'x',
    platform: '小红书',
    sourceDescription: 'x',
    likes: -1
  },
  { operation: 'publish-log.query', workspace: '/outside' }
])('rejects unscoped or invalid native log input %j', (value) => {
  expect(() => parseEaselPublishLogNativeRequest(value)).toThrow()
})
