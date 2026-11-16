import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'

describe('Easel original publish analysis actual public service', () => {
  it('runs every original mode, consumes tracking export and restores/open reports without changing sources', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-publish-analysis-')))
    try {
      await mkdir(join(root, 'inputs'))
      const dataset = JSON.stringify({
        entries: [
          {
            id: 'A',
            title: 'A',
            profile: 'example',
            platform: 'xhs',
            type: '图文',
            published_at: '2026-10-01T08:00:00+08:00',
            tags: ['教程'],
            initial_metrics: { views: 100, likes: 10, comments: 0, shares: 0 }
          },
          {
            id: 'B',
            title: 'B',
            profile: 'example',
            platform: 'xhs',
            type: '视频',
            published_at: '2026-10-01T20:00:00+08:00',
            tags: ['效率'],
            initial_metrics: { views: 300, likes: 30, comments: 0, shares: 0 }
          }
        ]
      })
      await writeFile(join(root, 'inputs/events.json'), dataset)
      const openFile = vi.fn(async () => '')
      const options = {
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        resolveContext: async () => ({ path: root, executionHostId: 'local' as const }),
        chooseFiles: async () => [],
        openFile
      }
      const content = createEaselContentOperations(options)
      for (const [date, followers] of [
        ['2026-10-01', 100],
        ['2026-10-02', 120],
        ['2026-10-03', 125]
      ] as const) {
        await content.execute({
          operation: 'tracking.run',
          mode: 'snapshot',
          profile: 'example',
          platform: 'xhs',
          date,
          followers,
          outputPath: `outputs/snapshot-${date}.json`,
          sourceDescription: 'Isolated observed fixtures, not actual account data'
        })
      }
      await content.execute({
        operation: 'tracking.run',
        mode: 'export-followers',
        profile: 'example',
        platform: 'xhs',
        followerPath: 'outputs/followers.json',
        outputPath: 'outputs/export.json',
        sourceDescription: 'Derived isolated snapshot export'
      })
      const followersBefore = await readFile(join(root, 'outputs/followers.json'), 'utf-8')
      for (const mode of ['time', 'tags', 'types', 'all', 'growth'] as const) {
        const request = {
          operation: 'publish-analysis.run' as const,
          mode,
          inputPath: 'inputs/events.json',
          outputPath: `outputs/${mode}.json`,
          sourceDescription: 'Synthetic provided publication events, no external publishing',
          timeZone: 'Asia/Shanghai',
          ...(mode === 'growth' ? { followerPath: 'outputs/followers.json' } : {})
        }
        const result = await content.execute(request)
        if (result.value.kind !== 'publish_analysis_report' || !result.value.recordPath) {
          throw new Error('Original analysis result or saved receipt missing')
        }
        expect(result.value.analysis.summary).toMatchObject({ total: 2 })
        if (mode === 'growth') {
          expect(result.value.analysis.mode_D_growth).toMatchObject({
            ranking: [
              { delta_24h: 20, delta_7d: 25 },
              { delta_24h: 20, delta_7d: 25 }
            ]
          })
        }
        const id = basename(result.value.recordPath, '.json')
        const restarted = createEaselContentOperations(options)
        const restored = await restarted.execute({ operation: 'production.get', id })
        expect(restored.value).toMatchObject({
          kind: 'production_record',
          record: { value: result.value }
        })
        expect(await restarted.openProductionArtifact({ id, index: 0 })).toEqual({ accepted: true })
        expect(openFile).toHaveBeenLastCalledWith(join(root, `outputs/${mode}.json`))
        await expect(content.execute(request)).rejects.toThrow('Export destination already exists')
      }
      expect(await readFile(join(root, 'inputs/events.json'), 'utf-8')).toBe(dataset)
      expect(await readFile(join(root, 'outputs/followers.json'), 'utf-8')).toBe(followersBefore)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 30000)
})
