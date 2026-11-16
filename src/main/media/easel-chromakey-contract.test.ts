import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original chromakey under the existing native media owner', () => {
  it('advertises and parses four explicit background choices', () => {
    expect(nativeExportDefinitions.some((t) => t.name === 'easel_chromakey')).toBe(true)
    for (const background of [
      { kind: 'image', path: 'inputs/background.png' },
      { kind: 'video', path: 'inputs/background.mp4' },
      { kind: 'color', color: 'white' },
      { kind: 'blur' }
    ]) {
      const fields = {
        mode: 'key',
        inputPath: 'inputs/foreground.mp4',
        background,
        parameters: { color: '0x00ff00', similarity: 0.3, blend: 0.1 },
        outputPath: 'outputs/key/composited.mp4'
      }
      const request = parseNativeExportRequest('easel_chromakey', fields)
      expect(request).toEqual({ ...fields, operation: 'chromakey.run' })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
    expect(parseNativeExportRequest('easel_chromakey', { mode: 'selftest' })).toEqual({
      operation: 'chromakey.run',
      mode: 'selftest'
    })
  })
  it('rejects ambiguous backgrounds, filter injection and owner overrides', () => {
    for (const fields of [
      { mode: 'key', inputPath: 'fg.mp4' },
      {
        mode: 'key',
        inputPath: 'fg.mp4',
        background: { kind: 'color', color: 'blue', path: 'bg.png' }
      },
      { mode: 'key', inputPath: 'fg.mp4', background: { kind: 'color', color: 'blue;null[out]' } },
      {
        mode: 'key',
        inputPath: 'fg.mp4',
        background: { kind: 'blur' },
        parameters: { similarity: 0 }
      },
      { mode: 'selftest', workspacePath: '/other' }
    ]) {
      expect(() => parseNativeExportRequest('easel_chromakey', fields)).toThrow()
    }
  })
  it('accepts truthful replacement results through the public facade', () => {
    const value = {
      kind: 'chromakey',
      mode: 'selftest',
      status: 'passed',
      sourceAuthority: 'registered/alternate.py',
      runtimeTools: {},
      executedCommands: [],
      originalReport: 'actual selftest',
      diagnostics: '',
      backend: { id: 'alternate', capability: 'chromakey.run', sourceHashes: {} },
      artifacts: []
    }
    expect(
      easelContentResultSchema.parse({
        workspace: { name: 'workspace' },
        module: 'easel.content',
        sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
        value
      }).value
    ).toEqual(value)
  })
})
