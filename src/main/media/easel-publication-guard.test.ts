import { afterEach, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})

const draft = {
  title: 'AI 技术科普',
  body: '介绍 Claude、GPT 与由 AI 生成的内容。',
  tags: '技术,知识',
  platforms: ['zhihu'],
  overrides: {},
  media: []
}

function prepare(change: object) {
  workspace = mkdtempSync(join(tmpdir(), 'studio-publication-guard-'))
  const owner = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  return owner.execute(
    easelContentWriteSchema.parse({
      operation: 'publication.prepare',
      mode: 'publish',
      draft: { ...draft, ...change }
    })
  )
}

it.each([
  { field: 'title', change: { title: `sk-${'unit-fixture'.repeat(4)}` } },
  { field: 'body', change: { body: '内部服务地址 192.168.12.34:8080' } },
  { field: 'tags', change: { tags: 'api_key=synthetic_fixture_value' } },
  { field: 'platform text', change: { overrides: { zhihu: '内部路径 /root/.openclaw/data' } } }
])('blocks sensitive $field before creating a publication workflow', async ({ change }) => {
  await expect(prepare(change)).rejects.toThrow('敏感信息')
  expect(existsSync(join(workspace, 'outputs/publication-inputs'))).toBe(false)
})

it('allows normal AI technical writing and ignores versions of unselected platforms', async () => {
  const result = await prepare({ overrides: { 'wechat-oa': '内部地址 192.168.12.34' } })
  expect(result.value).toMatchObject({ kind: 'workflow_task', id: 'platform-publication' })
})
