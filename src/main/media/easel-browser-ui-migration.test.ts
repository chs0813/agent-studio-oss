import { afterEach, expect, it } from 'vitest'
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselMigrationSourceGrants } from './easel-migration-source-grants'
import { createEaselOutputFileReaders } from './easel-output-directory'
import { createRuntimeFileCommands } from '../runtime/orca-runtime-files-test-harness'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'

let fixture = ''
afterEach(() => {
  if (fixture) {
    rmSync(fixture, { recursive: true, force: true })
  }
})
const browser = (body = '历史全文') => ({
  format: 'easel-browser-ui',
  version: 1,
  exportedAt: '2026-10-14T10:00:00.000Z',
  storage: {
    easel_sessions: [
      {
        id: 'old-session',
        title: '原会话',
        created: 1700000000000,
        archived: true,
        persona: '原画像',
        messages: [
          {
            role: 'user',
            content: body,
            agentContent: `${body}\n附件引用`,
            attachments: [{ id: 'old-file', name: '附件.mp4', path: 'outputs/_uploads/old.mp4' }],
            thinking: '原历史说明',
            activity: '原步骤'
          }
        ]
      }
    ],
    easel_active_session: 'old-session',
    easel_publish_draft: {
      title: '原稿',
      body: '原正文',
      tags: '话题',
      platforms: ['zhihu'],
      overrides: {}
    },
    easel_analytics: {
      zhihu: {
        platform: 'zhihu',
        nickname: '原作者',
        loggedIn: true,
        followers: null,
        likes: 12,
        following: 3,
        posts: 1,
        fetched_at: 1700000000,
        growth: { week: { followers: -2, likes: null, posts: 1, since_days: 7 } },
        metrics: [{ label: '阅读', value: '—', vs: '' }],
        notes: [{ title: '旧作品', url: 'https://example.com/post' }]
      }
    }
  },
  tabSession: 'old-session'
})
function prepare() {
  fixture = realpathSync(mkdtempSync(join(tmpdir(), 'easel-browser-ui-host-')))
  const workspace = join(fixture, 'workspace')
  const source = join(fixture, 'legacy')
  mkdirSync(workspace)
  mkdirSync(source)
  const grants = createEaselMigrationSourceGrants(join(fixture, 'plugin-settings'))
  const { commands, store } = createRuntimeFileCommands({ path: workspace })
  Object.assign(store, {
    getRepos: () => [],
    getSettings: () => createGlobalSettingsFixture({ workspaceDir: workspace })
  })
  const readers = createEaselOutputFileReaders(commands)
  const service = () =>
    createEaselContentOperations({
      bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
      chooseFiles: async () => [],
      chooseLegacyDirectory: async () => source,
      resolveContext: async () => ({
        path: workspace,
        executionHostId: 'local',
        worktreeId: 'wt-1'
      }),
      legacySourceGrants: grants,
      readOutputViewer: readers.readOutputViewer
    })
  return { workspace, source, service }
}
it('imports the complete browser snapshot through the existing asset owner, cold-reads and reuses it, then safely rolls back', async () => {
  const { workspace, source, service } = prepare()
  const raw = JSON.stringify(browser('中文历史'.repeat(200000)))
  expect(Buffer.byteLength(raw)).toBeGreaterThan(2 * 1024 * 1024)
  const sourceFile = join(source, 'easel-browser-ui.json')
  writeFileSync(sourceFile, raw)
  const plan = await service().importLegacy()
  if (plan.value.kind !== 'migration') {
    throw new Error('Migration plan required')
  }
  expect(plan.value.items).toHaveLength(1)
  const item = plan.value.items[0]
  expect(item.name).toContain('旧浏览器 UI 快照')
  const id = plan.value.entry.id
  await service().execute({ operation: 'migrations.apply', id })
  expect(readFileSync(sourceFile, 'utf8')).toBe(raw)
  expect(readFileSync(join(workspace, item.targetPath), 'utf8')).toBe(raw)
  const again = await service().importLegacy()
  if (again.value.kind !== 'migration') {
    throw new Error('Migration plan required')
  }
  expect(again.value.entry.id).toBe(id)
  const assets = await service().execute({ operation: 'assets.list', archived: false, offset: 0 })
  if (assets.value.kind !== 'assets') {
    throw new Error('Asset catalogue required')
  }
  expect(assets.value.items).toHaveLength(1)
  expect(assets.value.items[0].name).toContain('旧浏览器 UI 快照')
  rmSync(sourceFile)
  const viewed = await service().execute({ operation: 'outputs.viewer', path: item.targetPath })
  expect(viewed.value).toEqual({
    kind: 'output_viewer',
    format: 'text',
    path: item.targetPath,
    worktreeId: 'wt-1',
    workspacePath: workspace,
    filePath: join(workspace, item.targetPath)
  })
  await service().execute({ operation: 'migrations.rollback', id })
  expect(readFileSync(join(workspace, '.easel-studio/assets.json'), 'utf8')).not.toContain(
    assets.value.items[0].id
  )
})
it('keeps equal-byte migration files distinct and reuses native imports without changing their identity', async () => {
  const { workspace, source, service } = prepare()
  const outputs = join(source, 'outputs')
  mkdirSync(outputs)
  const body = 'source,count\nfixture,1\n'
  writeFileSync(join(outputs, 'report.csv'), body)
  writeFileSync(join(outputs, 'notes.txt'), body)
  const native = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    chooseFiles: async () => [join(outputs, 'report.csv')],
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const })
  })
  const imported = await native.importFiles()
  if (imported.value.kind !== 'assets') {
    throw new Error('Native asset required')
  }
  const original = imported.value.items[0]
  await native.execute({ operation: 'assets.select', ids: [original.id] })
  const plan = await service().importLegacy()
  if (plan.value.kind !== 'migration') {
    throw new Error('Migration plan required')
  }
  expect(plan.value.items).toHaveLength(2)
  expect(plan.value.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'report.csv', action: 'reuse', targetPath: original.path }),
      expect.objectContaining({ name: 'notes.txt', action: 'new' })
    ])
  )
  const id = plan.value.entry.id
  await service().execute({ operation: 'migrations.apply', id })
  const cold = await service().execute({ operation: 'assets.list', archived: false, offset: 0 })
  if (cold.value.kind !== 'assets') {
    throw new Error('Asset catalogue required')
  }
  expect(cold.value.selected).toEqual([original.id])
  expect(cold.value.items).toHaveLength(2)
  expect(cold.value.items).toContainEqual(original)
  expect(cold.value.items.map((item) => item.mediaType).sort()).toEqual(['text/csv', 'text/plain'])
  for (const item of plan.value.items) {
    expect(readFileSync(join(workspace, item.targetPath), 'utf8')).toBe(body)
  }
  const again = await service().importLegacy()
  expect(again.value).toMatchObject({ kind: 'migration', entry: { id, state: 'applied' } })
  await service().execute({ operation: 'migrations.rollback', id })
  expect(
    (await native.execute({ operation: 'assets.list', archived: false, offset: 0 })).value
  ).toMatchObject({ kind: 'assets', selected: [original.id], items: [original] })
  expect(readFileSync(join(workspace, original.path), 'utf8')).toBe(body)
  expect(readFileSync(join(outputs, 'notes.txt'), 'utf8')).toBe(body)
})
it('applies and rolls back a previously prepared receipt with a legacy content-derived asset ID', async () => {
  const { workspace, source, service } = prepare()
  mkdirSync(join(source, 'outputs'))
  const body = 'legacy prepared receipt\n'
  writeFileSync(join(source, 'outputs/old.txt'), body)
  const plan = await service().importLegacy()
  if (plan.value.kind !== 'migration') {
    throw new Error('Migration plan required')
  }
  const id = plan.value.entry.id
  const receipt = join(workspace, '.easel-studio/migrations', `${id}.json`)
  const stored = JSON.parse(readFileSync(receipt, 'utf8'))
  const legacyId = createHash('sha256').update(body).digest('hex').slice(0, 32)
  const legacyPath = `outputs/_inbox/studio-assets/${legacyId}.txt`
  stored.items[0].assetId = legacyId
  stored.items[0].targetPath = legacyPath
  writeFileSync(receipt, JSON.stringify(stored))
  await service().execute({ operation: 'migrations.apply', id })
  const cold = await service().execute({ operation: 'assets.list', archived: false, offset: 0 })
  expect(cold.value).toMatchObject({
    kind: 'assets',
    items: [expect.objectContaining({ id: legacyId, path: legacyPath, name: 'old.txt' })]
  })
  expect(readFileSync(join(workspace, legacyPath), 'utf8')).toBe(body)
  await service().execute({ operation: 'migrations.rollback', id })
  expect(
    (await service().execute({ operation: 'assets.list', archived: false, offset: 0 })).value
  ).toMatchObject({ kind: 'assets', items: [] })
  expect(readFileSync(join(source, 'outputs/old.txt'), 'utf8')).toBe(body)
})
it.each([
  { ...browser(), version: 2 },
  { ...browser(), storage: { easel_whoami: { loggedIn: true } } },
  {
    ...browser(),
    storage: {
      easel_sessions: [{ id: 'x', title: 'x', created: 1, messages: [], sessionKey: 'old-control' }]
    }
  },
  {
    ...browser(),
    storage: {
      easel_sessions: [{ id: 'x', title: 'x', created: 1, messages: [], pendingTurnId: 'old-job' }]
    }
  },
  { ...browser(), storage: { easel_analytics: { zhihu: { appSecret: 'not-a-real-secret' } } } },
  { ...browser(), storage: { easel_analytics: { zhihu: { followers: true } } } }
])(
  'rejects unknown versions, authentication/control fields and invalid observations without writing destination data: %j',
  async (invalid) => {
    const { workspace, source, service } = prepare()
    const raw = JSON.stringify(invalid)
    const file = join(source, 'easel-browser-ui.json')
    writeFileSync(file, raw)
    await expect(service().importLegacy()).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe(raw)
    const assets = await service().execute({ operation: 'assets.list', archived: false, offset: 0 })
    if (assets.value.kind !== 'assets') {
      throw new Error('Asset catalogue required')
    }
    expect(assets.value.items).toEqual([])
    expect(workspace).not.toBe(source)
  }
)
it('rejects an export symlink using the original source grant and symlink boundary', async () => {
  const { source, service } = prepare()
  const other = join(fixture, 'outside.json')
  writeFileSync(other, JSON.stringify(browser()))
  symlinkSync(other, join(source, 'easel-browser-ui.json'))
  await expect(service().importLegacy()).rejects.toThrow(/symlink/)
})
