import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { createEaselContentOperations } from './easel-content-operations'

const workspace = process.env.EASEL_REMOVE_BG_CASE_DIR
describe.runIf(workspace)(
  'completed photographic segmentation through the real host facade',
  () => {
    it('checks the cached runtime and reads persisted artifacts without repeating inference', async () => {
      if (!workspace) {
        throw new Error('Provide the completed photographic case directory')
      }
      const operations = createEaselContentOperations({
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        python: process.env.ORCA_MEDIA_PYTHON,
        resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
        chooseFiles: async () => []
      })
      const checked = await operations.execute(
        easelContentWriteSchema.parse({
          operation: 'image.remove-bg',
          mode: 'check',
          model: 'u2netp'
        })
      )
      expect(checked.value).toMatchObject({
        kind: 'background_removal',
        runtimeReady: true,
        modelCache: { cached: true },
        artifacts: []
      })
      expect(checked.value).not.toHaveProperty('recordPath')
      for (const name of ['transparent', 'solid', 'scene', 'jpeg-fallback']) {
        const original: unknown = JSON.parse(
          await readFile(join(workspace, 'qa', `${name}.json`), 'utf8')
        )
        const parsed = easelContentResultSchema.parse(original)
        if (!('recordPath' in parsed.value) || !parsed.value.recordPath) {
          throw new Error('The real production record is missing')
        }
        const record = await operations.execute(
          easelContentReadSchema.parse({
            operation: 'production.get',
            id: basename(parsed.value.recordPath, '.json')
          })
        )
        expect(record.value).toMatchObject({
          kind: 'production_record',
          record: { value: parsed.value }
        })
      }
      const listed = await operations.execute(
        easelContentReadSchema.parse({ operation: 'production.list' })
      )
      expect(listed.value).toMatchObject({ kind: 'production_records', total: 4 })
    }, 120_000)
  }
)
