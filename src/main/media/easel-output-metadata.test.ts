import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createEaselContentOperations } from './easel-content-operations'
import { parseEaselAssetNativeRequest } from './easel-assets-native-tool'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})

async function prepare(metadata: unknown) {
  workspace = mkdtempSync(join(tmpdir(), 'easel-project-metadata-'))
  const project = join(workspace, 'outputs', 'legacy')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'article.md'), '原稿')
  writeFileSync(join(project, 'cover.png'), 'image fixture')
  writeFileSync(join(workspace, 'outside.png'), 'private fixture')
  const raw = typeof metadata === 'string' ? metadata : JSON.stringify(metadata)
  writeFileSync(join(project, '.easel.json'), raw)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const result = await content.execute({ operation: 'assets.scan' })
  if (result.value.kind !== 'assets') {
    throw new Error('asset catalogue expected')
  }
  const entry = result.value.items.find((item) => item.name === 'article.md')
  if (!entry) {
    throw new Error('legacy article expected')
  }
  return { content, entry, project, raw }
}

it('reads original project headers and real deliverables through the existing asset consumer', async () => {
  const { content, entry, project, raw } = await prepare({
    title: '旧项目',
    summary: '原项目说明',
    platform: 'xhs',
    kind: 'article',
    status: 'draft',
    tags: ['历史'],
    cover: 'cover.png',
    deliverables: ['article.md', 'missing.md'],
    steps: ['private orchestration']
  })
  const result = await content.execute(
    parseEaselAssetNativeRequest({ action: 'project', id: entry.id })
  )
  expect(result.value).toMatchObject({
    kind: 'asset_project',
    project: {
      path: 'outputs/legacy',
      title: '旧项目',
      summary: '原项目说明',
      platform: 'xhs',
      kind: 'article',
      status: 'draft',
      tags: ['历史'],
      cover: 'outputs/legacy/cover.png',
      deliverables: ['article.md', 'missing.md'],
      deliverablePaths: ['outputs/legacy/article.md']
    }
  })
  expect((await content.execute({ operation: 'assets.get', id: entry.id })).value).toEqual({
    kind: 'asset',
    entry
  })
  expect(JSON.stringify(result.value)).not.toContain('private orchestration')
  expect(readFileSync(join(project, '.easel.json'), 'utf8')).toBe(raw)
  expect(readFileSync(join(project, 'article.md'), 'utf8')).toBe('原稿')
})

it('falls back to a real media deliverable and omits metadata paths outside outputs', async () => {
  const { content, entry } = await prepare({
    title: '路径边界',
    cover: '../../outside.png',
    deliverables: ['../../outside.png', 'missing.png', 'cover.png']
  })
  expect(
    (await content.execute({ operation: 'assets.project', id: entry.id })).value
  ).toMatchObject({
    project: { cover: 'outputs/legacy/cover.png', deliverablePaths: ['outputs/legacy/cover.png'] }
  })
})

it.each(['{broken', '[]', '{}'])(
  'preserves unreadable or empty legacy metadata %s',
  async (raw) => {
    const { content, entry, project } = await prepare(raw)
    const result = await content.execute({ operation: 'assets.project', id: entry.id })
    expect(result.value).toEqual({ kind: 'asset_project', project: null })
    expect(readFileSync(join(project, '.easel.json'), 'utf8')).toBe(raw)
  }
)

it.runIf(process.platform !== 'win32')(
  'does not read a metadata symlink outside outputs',
  async () => {
    const { content, entry, project } = await prepare({ title: 'original' })
    rmSync(join(project, '.easel.json'))
    symlinkSync(join(workspace, 'outside.png'), join(project, '.easel.json'))
    expect((await content.execute({ operation: 'assets.project', id: entry.id })).value).toEqual({
      kind: 'asset_project',
      project: null
    })
    expect(readFileSync(join(workspace, 'outside.png'), 'utf8')).toBe('private fixture')
  }
)

it('keeps the native project query bound to the selected workspace without caller identity overrides', () => {
  const id = 'a'.repeat(32)
  expect(parseEaselAssetNativeRequest({ action: 'project', id })).toEqual({
    operation: 'assets.project',
    id
  })
  for (const agentType of ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode']) {
    expect(() => parseEaselAssetNativeRequest({ action: 'project', id, agentType })).toThrow()
  }
})
