import { describe, expect, it } from 'vitest'
import { easelContentReadSchema, easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

describe('selected media prerequisite diagnostics', () => {
  it('uses the existing read contract and rejects unknown or duplicate selections', () => {
    const request = { operation: 'environment.check', capabilities: ['audio.run', 'video.run'] }
    expect(easelContentReadSchema.parse(request)).toEqual(request)
    expect(easelContentWriteSchema.safeParse(request).success).toBe(false)
    for (const capabilities of [[], ['openclaw'], ['audio.run', 'audio.run']]) {
      expect(easelContentReadSchema.safeParse({ ...request, capabilities }).success).toBe(false)
    }
    expect(easelContentReadSchema.safeParse({ ...request, model: '../model' }).success).toBe(false)
  })

  it('retains failed prerequisites without treating them as a successful production result', () => {
    const result = {
      kind: 'environment_check',
      scope: 'selected_media_dependencies',
      pythonExecutable: '/host/python3',
      checks: [
        {
          capability: 'asr.run',
          backend: 'easel-faster-whisper',
          name: 'asr.model',
          status: 'failed',
          detail: 'small: local model files missing'
        }
      ]
    }
    const envelope = {
      workspace: { name: 'selected-workspace' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
      value: result
    }
    expect(easelContentResultSchema.parse(envelope)).toEqual(envelope)
    expect(
      easelContentResultSchema.safeParse({ ...envelope, value: { ...result, checks: [] } }).success
    ).toBe(false)
    expect(
      easelContentResultSchema.safeParse({ ...envelope, value: { ...result, status: 'passed' } })
        .success
    ).toBe(false)
  })

  it('uses a common host and panel deadline above the existing renderer probes', () => {
    expect(easelProductionTimeoutMs({ operation: 'environment.check' })).toBe(180_000)
  })
})
