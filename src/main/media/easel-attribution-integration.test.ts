import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'

describe('Easel offline attribution actual public content operations', () => {
  it('runs original ROI, validates its report, restores the record and opens the exact artifact', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'easel-attribution-integration-')))
    try {
      await mkdir(join(root, 'inputs'))
      const dataset = JSON.stringify([
        {
          name: 'Fixture',
          ad_spend: 100,
          production_cost: 100,
          conversions: 4,
          avg_order_value: 100
        }
      ])
      await writeFile(join(root, 'inputs/campaigns.json'), dataset)
      const openFile = vi.fn(async () => '')
      const options = {
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        resolveContext: async () => ({ path: root, executionHostId: 'local' as const }),
        chooseFiles: async () => [],
        openFile
      }
      const content = createEaselContentOperations(options)
      const result = await content.execute({
        operation: 'attribution.run',
        mode: 'roi',
        inputPath: 'inputs/campaigns.json',
        outputPath: 'outputs/roi.json',
        sourceDescription: 'Synthetic acceptance dataset, not account results'
      })
      if (result.value.kind !== 'attribution_report' || !result.value.recordPath) {
        throw new Error('Attribution result or persisted receipt missing')
      }
      expect(result.value.analysis).toMatchObject({
        ranking: [{ metrics: { roi_pct: 100, profit: 200 } }]
      })
      expect(await readFile(join(root, 'inputs/campaigns.json'), 'utf-8')).toBe(dataset)
      const id = basename(result.value.recordPath, '.json')
      const reloaded = await createEaselContentOperations(options).execute({
        operation: 'production.get',
        id
      })
      expect(reloaded.value).toMatchObject({
        kind: 'production_record',
        record: { value: result.value }
      })
      expect(await content.openProductionArtifact({ id, index: 0 })).toEqual({ accepted: true })
      expect(openFile).toHaveBeenCalledWith(join(root, 'outputs/roi.json'))
      await expect(
        content.execute({
          operation: 'attribution.run',
          mode: 'roi',
          inputPath: 'inputs/campaigns.json',
          outputPath: 'outputs/roi.json',
          sourceDescription: 'Synthetic acceptance dataset'
        })
      ).rejects.toThrow('already exists')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)
})
