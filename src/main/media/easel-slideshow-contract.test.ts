import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original slideshow through the existing media owner', () => {
  it('advertises and parses original builds with explicitly confirmed size', () => {
    expect(nativeExportDefinitions.some((tool) => tool.name === 'easel_slideshow')).toBe(true)
    const fields = {
      mode: 'build',
      inputPaths: ['inputs/red.png', 'inputs/blue.png'],
      parameters: { size: '320x240', per: 1, transition: 'fade', captions: 'first|second' },
      outputPath: 'outputs/show/video.mp4'
    }
    const request = parseNativeExportRequest('easel_slideshow', fields)
    expect(request).toEqual({ ...fields, operation: 'slideshow.run' })
    expect(easelContentWriteSchema.parse(request)).toEqual(request)
    expect(parseNativeExportRequest('easel_slideshow', { mode: 'selftest' })).toEqual({
      operation: 'slideshow.run',
      mode: 'selftest'
    })
  })
  it('requires explicit dimensions and rejects execution-owner overrides', () => {
    for (const fields of [
      { mode: 'build', inputPaths: ['inputs/red.png'] },
      { mode: 'build', parameters: { size: '321x240' } },
      { mode: 'selftest', workspacePath: '/other' }
    ]) {
      expect(() => parseNativeExportRequest('easel_slideshow', fields)).toThrow()
    }
  })
  it('accepts truthful replacement authority without permitting input spoofing', () => {
    const value = {
      kind: 'slideshow',
      mode: 'selftest',
      status: 'passed',
      sourceAuthority: 'registered/replacement.py',
      runtimeTools: {},
      executedCommands: [],
      originalReport: 'actual selftest',
      diagnostics: '',
      backend: { id: 'registered-replacement', capability: 'slideshow.run', sourceHashes: {} },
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
    expect(() =>
      parseNativeExportRequest('easel_slideshow', {
        mode: 'selftest',
        sourceAuthority: 'registered/replacement.py'
      })
    ).toThrow()
  })
})
