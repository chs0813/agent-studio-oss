import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { easelClipifyWriteSchema, easelClipifyResultSchema } from '../../shared/media/easel-clipify'
import { createEaselContentOperations } from './easel-content-operations'
import { parseNativeExportRequest } from './easel-native-export-requests'

const workspace = process.env.EASEL_CLIPIFY_VIDEO_CASE_DIR
describe.runIf(workspace)('actual original Clipify video outputs through the existing host', () => {
  it('reads video/probe/font/word artifacts and cold records before one native probe call', async () => {
    if (!workspace) {
      throw new Error('Provide the completed real video component case')
    }
    const operations = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    for (const label of [
      'probe',
      'pan-clean',
      'pan-opus',
      'split-karaoke',
      'wide-minimal',
      'square-clean'
    ]) {
      const raw: unknown = JSON.parse(
        await readFile(join(workspace, 'qa', `${label}-stdout.json`), 'utf8')
      )
      if (!raw || typeof raw !== 'object' || !('value' in raw)) {
        throw new Error('Original Clipify envelope is required')
      }
      easelClipifyResultSchema.parse(raw.value)
      const report = easelContentResultSchema.parse(raw)
      const value = report.value
      if (value.kind !== 'clipify' || !value.recordPath) {
        throw new Error('Clipify actual artifact receipt is required')
      }
      expect(value.geometry?.displayWidth).toBe(640)
      expect(value.geometry?.displayHeight).toBe(360)
      if (value.mode === 'render') {
        expect(value.outputInfo?.hasAudio).toBe(true)
        expect(value.outputInfo?.durationSeconds).toBeCloseTo(
          value.inputInfo?.durationSeconds ?? 0,
          0
        )
      }
      const cold = await operations.execute({
        operation: 'production.get',
        id: basename(value.recordPath, '.json')
      })
      expect(cold.value).toMatchObject({ kind: 'production_record', record: { value } })
      for (const artifact of value.artifacts) {
        const bytes = await readFile(join(workspace, artifact.path))
        expect(bytes.byteLength).toBe(artifact.bytes)
        expect(`sha256:${createHash('sha256').update(bytes).digest('hex')}`).toBe(artifact.sha256)
        if (artifact.mediaType === 'text/x-ssa') {
          expect(bytes.toString('utf8').match(/^Dialogue:/gm)).toHaveLength(22)
          expect(bytes.toString('utf8')).toContain(`PlayResX: ${value.outputInfo?.width}`)
          expect(bytes.toString('utf8')).toContain(`PlayResY: ${value.outputInfo?.height}`)
        }
      }
      for (const font of value.renderFonts ?? []) {
        expect(
          createHash('sha256')
            .update(await readFile(font.path))
            .digest('hex')
        ).toBe(font.sha256)
      }
      const request: unknown = JSON.parse(
        await readFile(join(workspace, 'qa', `${label}-request.json`), 'utf8')
      )
      const { operation, ...input } = easelClipifyWriteSchema.parse(request)
      expect(parseNativeExportRequest('easel_clipify', input)).toEqual({ operation, ...input })
    }
    const value = await operations.execute(
      easelClipifyWriteSchema.parse(
        parseNativeExportRequest('easel_clipify', {
          mode: 'probe',
          inputPath: 'inputs/clip.mp4',
          outputPath: `outputs/clipify/native-probe-${Date.now()}.png`
        })
      )
    )
    expect(value.value).toMatchObject({ kind: 'clipify', mode: 'probe', status: 'passed' })
  }, 30_000)
})
