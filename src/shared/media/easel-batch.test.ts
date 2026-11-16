import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'
import { easelProductionRecordSchema } from './easel-production-records'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

const input = {
  mode: 'run',
  media: 'image',
  action: 'resize',
  inputDirectory: 'inputs',
  outputDirectory: 'outputs/resized',
  parameters: { width: 160 }
}
const result = {
  kind: 'batch',
  mode: 'run',
  media: 'image',
  action: 'resize',
  status: 'partial',
  inputs: ['inputs/a.png', 'inputs/b.png'],
  succeeded: 1,
  failed: 1,
  failures: [{ inputPath: 'inputs/a.png', error: 'Invalid image' }],
  members: [],
  artifacts: [],
  originalSha256: 'a'.repeat(64),
  implementationSha256: 'b'.repeat(64)
}
describe('batch public admission and truthful recovery', () => {
  it('shares the content and native tool request contract', () => {
    const request = { operation: 'batch.run', ...input }
    expect(easelContentWriteSchema.parse(request)).toEqual(request)
    expect(easelProductionTimeoutMs(request)).toBeGreaterThan(90_000)
    expect(easelProductionTimeoutMs({ ...request, mode: 'preview' })).toBe(30_000)
  })
  it.each([
    { inputDirectory: '../outside' },
    { outputDirectory: 'inputs' },
    { parameters: { width: 0 } },
    { media: 'video' },
    { parameters: { apiKey: 'forbidden' } },
    { baseUrl: 'https://example.test' }
  ])('rejects unsafe or mismatched inputs %j', (extra) => {
    expect(
      easelContentWriteSchema.safeParse({ operation: 'batch.run', ...input, ...extra }).success
    ).toBe(false)
  })
  it('preserves partial results through the saved production projection', () => {
    const record = {
      id: 'a'.repeat(32),
      operation: 'batch.run',
      createdAt: '2026-10-08T00:00:00Z',
      title: 'Batch',
      value: result
    }
    expect(easelProductionRecordSchema.parse(record).value).toEqual(result)
    expect(
      easelContentResultSchema.safeParse({
        workspace: { path: '/owner', name: 'owner' },
        module: 'easel.content',
        sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
        value: result
      }).success
    ).toBe(true)
  })
})
