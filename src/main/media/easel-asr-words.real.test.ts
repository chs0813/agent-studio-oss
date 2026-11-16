import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { createEaselContentOperations } from './easel-content-operations'

const workspace = process.env.EASEL_ASR_WORD_CASE_DIR
describe.runIf(workspace)('completed real human speech through the shared ASR owner', () => {
  it('reads persisted word and default JSON after process exit without repeating inference', async () => {
    if (!workspace) {
      throw new Error('Provide the completed real speech case directory')
    }
    const operations = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python: process.env.ORCA_MEDIA_PYTHON,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => []
    })
    const info = await operations.execute(
      easelContentWriteSchema.parse({ operation: 'asr.run', mode: 'info' })
    )
    expect(info.value).toMatchObject({
      kind: 'asr',
      mode: 'info',
      modelAvailability: { base: { ready: true } },
      artifacts: []
    })
    for (const label of ['words', 'legacy']) {
      const original: unknown = JSON.parse(
        await readFile(join(workspace, 'qa', `${label}-stdout.json`), 'utf8')
      )
      const parsed = easelContentResultSchema.parse(original)
      const value = parsed.value
      if (value.kind !== 'asr' || !value.runtimeModel || !value.sources) {
        throw new Error('Actual ASR model and input provenance are required')
      }
      expect(value).toMatchObject({
        status: 'passed',
        speechDetected: true,
        runtimeModel: { requestedModel: 'base', localFilesOnly: true }
      })
      expect(value.artifacts).toHaveLength(1)
      for (const artifact of value.artifacts) {
        const bytes = await readFile(join(workspace, artifact.path))
        expect(bytes.byteLength).toBe(artifact.bytes)
        expect(`sha256:${createHash('sha256').update(bytes).digest('hex')}`).toBe(artifact.sha256)
        if (label === 'words') {
          expect(value.wordCount).toBeGreaterThan(0)
          expect(value.parameters?.wordTimestamps).toBe(true)
          expect(JSON.parse(bytes.toString('utf8'))).toMatchObject({ wordTimestamps: true })
        } else {
          expect(value).not.toHaveProperty('wordCount')
          expect(JSON.parse(bytes.toString('utf8'))).not.toHaveProperty('wordSegments')
        }
      }
      for (const source of value.sources) {
        const bytes = await readFile(source.path)
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(source.sha256)
      }
      for (const [name, fingerprint] of Object.entries(value.runtimeModel.files)) {
        const bytes = await readFile(join(value.runtimeModel.path, name))
        expect(bytes.byteLength).toBe(fingerprint.bytes)
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(fingerprint.sha256)
      }
    }
  })
})
