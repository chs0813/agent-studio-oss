import { afterEach, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it.each([
  ['skill-rss-aggregator', 1],
  ['skill-news-intelligence', 3],
  ['skill-trending-topics', 1],
  ['skill-trend-rider', 0],
  ['skill-ugc-discovery', 0],
  ['skill-algorithm-updates', 2]
] as const)(
  'prepares original %s through the actual public host without inventing source results',
  async (name, referenceCount) => {
    workspace = mkdtempSync(join(tmpdir(), 'studio-news-task-host-'))
    const owner = createEaselContentOperations({
      bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    const result = await owner.execute({
      operation: 'skills.prepare',
      name,
      input: '公共宿主协议验收；没有提供真实新闻、UGC素材或平台政策公告。'
    })
    expect(result.module).toBe('easel.content')
    expect(result.value.kind).toBe('skill_task')
    if (result.value.kind !== 'skill_task') {
      throw new Error('Original skill task required')
    }
    expect(result.value.name).toBe(name)
    expect(result.value.references).toHaveLength(referenceCount)
    expect(result.value.prompt).toContain('orca factory call')
    expect(result.value.prompt).toContain('原目录或配置不证明最新事实')
    expect(existsSync(join(workspace, '.easel-studio/rss-latest.json'))).toBe(false)
    expect(existsSync(join(workspace, '.easel-studio/news-latest.json'))).toBe(false)
  }
)
