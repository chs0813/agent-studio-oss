import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'

describe('Easel original tracking actual public content operations', () => {
  it('persists snapshots, computes trends, exports follower data and reopens immutable receipts', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-tracking-integration-')))
    try {
      const openFile = vi.fn(async () => '')
      const options = {
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        resolveContext: async () => ({ path: root, executionHostId: 'local' as const }),
        chooseFiles: async () => [],
        openFile
      }
      const content = createEaselContentOperations(options)
      const common = {
        operation: 'tracking.run' as const,
        profile: 'example',
        platform: 'xhs',
        sourceDescription: 'Synthetic observed fixtures, not actual account performance'
      }
      const first = await content.execute({
        ...common,
        mode: 'snapshot',
        date: '2026-10-01',
        followers: 100,
        outputPath: 'outputs/day-one.json'
      })
      if (
        first.value.kind !== 'tracking_report' ||
        !first.value.recordPath ||
        !first.value.snapshotPath
      ) {
        throw new Error('Snapshot result or saved receipt missing')
      }
      const immutable = await readFile(join(root, 'outputs/day-one.json'), 'utf-8')
      await content.execute({
        ...common,
        mode: 'snapshot',
        date: '2026-10-02',
        followers: 120,
        outputPath: 'outputs/day-two.json'
      })
      const trend = await content.execute({
        ...common,
        mode: 'trend',
        outputPath: 'outputs/trend.json'
      })
      expect(trend.value).toMatchObject({
        kind: 'tracking_report',
        analysis: {
          current: 120,
          range: { points: 2 },
          per_point: [{ growth: 20 }]
        }
      })
      const exported = await content.execute({
        ...common,
        mode: 'export-followers',
        outputPath: 'outputs/export-report.json',
        followerPath: 'outputs/follower-data.json'
      })
      if (exported.value.kind !== 'tracking_report' || !exported.value.recordPath) {
        throw new Error('Follower export result or saved receipt missing')
      }
      expect(exported.value.artifacts).toHaveLength(2)
      expect(JSON.parse(await readFile(join(root, 'outputs/follower-data.json'), 'utf-8'))).toEqual(
        {
          version: '1.0',
          snapshots: [
            { profile: 'example', platform: 'xhs', recorded_at: '2026-10-01', followers: 100 },
            { profile: 'example', platform: 'xhs', recorded_at: '2026-10-02', followers: 120 }
          ]
        }
      )
      await content.execute({
        ...common,
        mode: 'snapshot',
        date: '2026-10-01',
        followers: 105,
        outputPath: 'outputs/day-one-corrected.json'
      })
      expect(await readFile(join(root, 'outputs/day-one.json'), 'utf-8')).toBe(immutable)
      const id = basename(first.value.recordPath, '.json')
      const restarted = createEaselContentOperations(options)
      const restored = await restarted.execute({ operation: 'production.get', id })
      expect(restored.value).toMatchObject({
        kind: 'production_record',
        record: { value: first.value }
      })
      expect(await restarted.openProductionArtifact({ id, index: 0 })).toEqual({ accepted: true })
      expect(openFile).toHaveBeenLastCalledWith(join(root, 'outputs/day-one.json'))
      const exportId = basename(exported.value.recordPath, '.json')
      expect(await restarted.openProductionArtifact({ id: exportId, index: 1 })).toEqual({
        accepted: true
      })
      expect(openFile).toHaveBeenLastCalledWith(join(root, 'outputs/follower-data.json'))
      await expect(
        content.execute({
          ...common,
          mode: 'snapshot',
          date: '2026-10-01',
          followers: 999,
          outputPath: 'outputs/day-one.json'
        })
      ).rejects.toThrow('Export destination already exists')
      expect(
        JSON.parse(await readFile(join(root, first.value.snapshotPath), 'utf-8'))
      ).toMatchObject({ account_metrics: { followers: 105 } })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 30000)
})
