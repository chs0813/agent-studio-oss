import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { easelContentReadSchema } from '../../shared/media/easel-content-requests'
import { easelClipifyWriteSchema } from '../../shared/media/easel-clipify'
import { createEaselContentOperations } from './easel-content-operations'
import { parseNativeExportRequest } from './easel-native-export-requests'

const workspace = process.env.EASEL_CLIPIFY_ATOMIC_CASE_DIR
describe.runIf(workspace)('original Clipify helpers through the actual shared host facade', () => {
  it('reads real persisted outputs and makes one native pan call without inference', async () => {
    if (!workspace) {
      throw new Error('Provide the completed original-helper case directory')
    }
    const operations = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    for (const label of ['analyze', 'pan', 'opus', 'karaoke', 'minimal', 'align']) {
      const raw: unknown = JSON.parse(
        await readFile(join(workspace, 'qa', `${label}-stdout.json`), 'utf8')
      )
      const report = easelContentResultSchema.parse(raw)
      if (report.value.kind !== 'clipify' || !report.value.recordPath) {
        throw new Error('Original Clipify output and persisted record are required')
      }
      const record = await operations.execute({
        operation: 'production.get',
        id: basename(report.value.recordPath, '.json')
      })
      expect(record.value).toMatchObject({
        kind: 'production_record',
        record: { value: report.value }
      })
      for (const artifact of report.value.artifacts) {
        const bytes = await readFile(join(workspace, artifact.path))
        expect(bytes.byteLength).toBe(artifact.bytes)
        expect(`sha256:${createHash('sha256').update(bytes).digest('hex')}`).toBe(artifact.sha256)
        if (report.value.mode === 'captions') {
          expect(bytes.toString('utf8').match(/^Dialogue:/gm)).toHaveLength(22)
        }
      }
      if (label === 'align') {
        expect(report.value.alignmentOffsetSeconds).toBe(3.25)
        expect(report.value.alignmentMemory?.pressure).toBe('normal')
      }
    }
    const result = await operations.execute(
      easelClipifyWriteSchema.parse(
        parseNativeExportRequest('easel_clipify', {
          mode: 'pan',
          segmentsPath: 'outputs/clipify/analyze.json',
          leftX: 0,
          rightX: 400,
          outputPath: `outputs/clipify/native-${Date.now()}.txt`
        })
      )
    )
    expect(result.value).toMatchObject({ kind: 'clipify', mode: 'pan', status: 'passed' })
    const listed = await operations.execute(
      easelContentReadSchema.parse({ operation: 'production.list' })
    )
    expect(listed.value).toMatchObject({ kind: 'production_records' })
  }, 30_000)
})
