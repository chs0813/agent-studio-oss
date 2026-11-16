import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { createEaselContentOperations } from './easel-content-operations'
import { z } from 'zod'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../shared/media/easel-content-requests'

const easelContentRequestSchema = z.union([easelContentReadSchema, easelContentWriteSchema])

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
function owner() {
  workspace = mkdtempSync(join(tmpdir(), 'studio-publication-host-'))
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  return async (request: unknown) => content.execute(easelContentRequestSchema.parse(request))
}
const draft = {
  title: '发布准备',
  body: '母版内容',
  tags: '知识,摄影',
  platforms: ['xiaohongshu', 'wechat-oa'],
  overrides: { 'wechat-oa': '微信正文' },
  media: []
}
it('prepares a frozen publication workflow with human confirmation before publishing', async () => {
  const call = owner()
  const prepared = await call({
    operation: 'publication.prepare',
    mode: 'publish',
    draft: { ...draft, platforms: ['zhihu'] }
  })
  expect(prepared.value).toMatchObject({
    kind: 'workflow_task',
    id: 'platform-publication',
    sourcePipeline: {
      kind: 'platform-publication',
      stages: [
        { id: 'prepare-publication', approvalAfter: { id: 'confirm-publication' } },
        { id: 'publish' },
        { id: 'readback' }
      ]
    }
  })
})

it('prepares all seven original publisher resources without a second account owner', async () => {
  const call = owner()
  mkdirSync(join(workspace, 'outputs'), { recursive: true })
  writeFileSync(join(workspace, 'outputs/fixture.mp4'), 'engineering fixture only')
  const prepared = await call({
    operation: 'publication.prepare',
    mode: 'publish',
    draft: {
      ...draft,
      platforms: [
        'xiaohongshu',
        'douyin',
        'kuaishou',
        'weixin-channels',
        'zhihu',
        'bilibili',
        'wechat-oa'
      ],
      media: ['outputs/fixture.mp4']
    }
  })
  expect(prepared.value.kind).toBe('workflow_task')
  if (prepared.value.kind !== 'workflow_task') {
    throw new Error('Missing publication workflow')
  }
  expect(prepared.value.steps).toHaveLength(7)
  expect(prepared.value.prompt).toContain('Studio浏览器owner')
  expect(prepared.value.prompt).toContain('超时或状态不明立即停止')
})

it('permits readback without a new draft and retains its bound result', async () => {
  const call = owner()
  const prepared = await call({
    operation: 'publication.prepare',
    mode: 'readback',
    draft: { ...draft, title: '', body: '', platforms: ['zhihu'], overrides: {} }
  })
  expect(prepared.value.kind).toBe('skill_task')
  if (prepared.value.kind !== 'skill_task') {
    throw new Error('Missing readback task')
  }
  const input = JSON.parse(prepared.value.input)
  expect(prepared.value.prompt).toContain('Studio')
  expect(prepared.value.prompt).toContain('unverifiable')
  mkdirSync(dirname(join(workspace, input.resultPath)), { recursive: true })
  writeFileSync(
    join(workspace, input.resultPath),
    JSON.stringify({ inputSha256: input.inputSha256, report: 'Fixture: account needs login' })
  )
  const result = await call({ operation: 'publication.result', snapshotPath: input.snapshotPath })
  expect(result.value).toMatchObject({
    kind: 'publication_result',
    mode: 'readback',
    report: 'Fixture: account needs login'
  })
  const reports = await call({ operation: 'publication.reports' })
  expect(reports.value).toMatchObject({
    kind: 'publication_reports',
    unreadable: 0,
    items: [
      {
        platforms: ['zhihu'],
        preview: 'Fixture: account needs login',
        snapshotPath: input.snapshotPath,
        inputSha256: input.inputSha256
      }
    ]
  })
  writeFileSync(
    join(workspace, input.resultPath),
    JSON.stringify({
      inputSha256: 'wrong',
      report: 'Forged fixture'
    })
  )
  expect((await call({ operation: 'publication.reports' })).value).toMatchObject({
    kind: 'publication_reports',
    items: [],
    unreadable: 1
  })
})

it('cold-reads complete Unicode drafts larger than plugin KV values without truncation', async () => {
  const call = owner()
  const large = {
    ...draft,
    body: '摄影'.repeat(20000),
    overrides: {
      xiaohongshu: '完整文本'.repeat(20000),
      'wechat-oa': '公众号内容'.repeat(20000)
    }
  }
  expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(256 * 1024)
  expect((await call({ operation: 'publication.load' })).value).toMatchObject({
    kind: 'publication_draft',
    draft: { platforms: ['xiaohongshu', 'douyin'] }
  })
  await call({ operation: 'publication.save', draft: large })
  expect((await call({ operation: 'publication.load' })).value).toEqual({
    kind: 'publication_draft',
    draft: large
  })
})
it('rejects unreadable existing drafts and invalid legacy imports without overwriting them', async () => {
  const call = owner()
  const path = join(workspace, 'outputs/_publish_draft.json')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '{broken')
  await expect(call({ operation: 'publication.save', draft })).rejects.toThrow()
  expect(readFileSync(path, 'utf8')).toBe('{broken')
  expect(
    easelContentRequestSchema.safeParse({
      operation: 'publication.save',
      draft: { ...draft, platforms: ['fake'] }
    }).success
  ).toBe(false)
  expect(
    easelContentRequestSchema.safeParse({
      operation: 'publication.save',
      draft: { ...draft, body: 'x'.repeat(1024 * 1024) }
    }).success
  ).toBe(false)
})
it('prepares immutable skill snapshots and accepts only their own complete adaptation results', async () => {
  const call = owner()
  const task = (await call({ operation: 'publication.prepare', mode: 'adapt', draft })).value
  if (task.kind !== 'skill_task') {
    throw new Error('Missing existing skill task')
  }
  const input = JSON.parse(task.input)
  const snapshot = readFileSync(join(workspace, input.snapshotPath))
  expect(createHash('sha256').update(snapshot).digest('hex')).toBe(input.inputSha256)
  expect(JSON.parse(snapshot.toString())).toMatchObject({ draft, mode: 'adapt' })
  expect(task.name).toBe('skill-content-repurposing')
  expect(task.prompt).toContain('不登录')
  await call({ operation: 'publication.save', draft: { ...draft, body: '后来修改' } })
  expect(readFileSync(join(workspace, input.snapshotPath))).toEqual(snapshot)
  const resultPath = join(workspace, input.resultPath)
  mkdirSync(dirname(resultPath), { recursive: true })
  writeFileSync(resultPath, JSON.stringify({ inputSha256: 'wrong', overrides: draft.overrides }))
  await expect(
    call({ operation: 'publication.result', snapshotPath: input.snapshotPath })
  ).rejects.toThrow()
  writeFileSync(
    resultPath,
    JSON.stringify({ inputSha256: input.inputSha256, overrides: { xiaohongshu: '仅一个平台' } })
  )
  await expect(
    call({ operation: 'publication.result', snapshotPath: input.snapshotPath })
  ).rejects.toThrow('complete text')
  writeFileSync(
    resultPath,
    JSON.stringify({
      inputSha256: input.inputSha256,
      overrides: { xiaohongshu: '完整小红书', 'wechat-oa': '完整微信' }
    })
  )
  expect(
    (await call({ operation: 'publication.result', snapshotPath: input.snapshotPath })).value
  ).toMatchObject({
    kind: 'publication_result',
    mode: 'adapt',
    overrides: { xiaohongshu: '完整小红书', 'wechat-oa': '完整微信' }
  })
  await expect(
    call({ operation: 'publication.result', snapshotPath: '../outside.json' })
  ).rejects.toThrow()
})
it('prepares real precheck instructions and preserves long platform notes in the original schedule owner', async () => {
  const call = owner()
  const task = (await call({ operation: 'publication.prepare', mode: 'check', draft })).value
  if (task.kind !== 'skill_task') {
    throw new Error('Missing existing skill task')
  }
  expect(task.name).toBe('skill-cross-platform-publish')
  expect(task.prompt).toContain('合规')
  const input = JSON.parse(task.input)
  const reportPath = join(workspace, input.resultPath)
  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(
    reportPath,
    JSON.stringify({
      inputSha256: input.inputSha256,
      report: 'Fixture only: 待核对风险及标题，账号未知。'
    })
  )
  expect(
    (await call({ operation: 'publication.result', snapshotPath: input.snapshotPath })).value
  ).toMatchObject({
    kind: 'publication_result',
    mode: 'check',
    report: 'Fixture only: 待核对风险及标题，账号未知。'
  })
  const note = '公众号'.repeat(7000)
  const scheduled = (
    await call({
      operation: 'schedule.create',
      title: draft.title,
      date: '2026-10-14',
      platform: '公众号',
      status: 'draft',
      note
    })
  ).value
  expect(scheduled).toMatchObject({ kind: 'planning_item', entry: { note, status: 'draft' } })
})
it('rejects missing or mixed media before creating a task snapshot', async () => {
  const call = owner()
  await expect(
    call({
      operation: 'publication.prepare',
      mode: 'adapt',
      draft: { ...draft, media: ['outputs/missing.mp4'] }
    })
  ).rejects.toThrow()
  const out = join(workspace, 'outputs')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'a.png'), 'fixture')
  writeFileSync(join(out, 'b.mp4'), 'fixture')
  await expect(
    call({
      operation: 'publication.prepare',
      mode: 'check',
      draft: { ...draft, media: ['outputs/a.png', 'outputs/b.mp4'] }
    })
  ).rejects.toThrow()
})
