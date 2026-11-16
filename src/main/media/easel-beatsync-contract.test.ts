import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original beat-sync video through the existing owner', () => {
  it('advertises and parses beat inspection and explicit-aspect builds', () => {
    expect(nativeExportDefinitions.some((tool) => tool.name === 'easel_beatsync')).toBe(true)
    for (const fields of [
      { mode: 'beats', musicPath: 'inputs/pulses.wav' },
      {
        mode: 'build',
        musicPath: 'inputs/pulses.wav',
        inputPaths: ['inputs/red.png'],
        parameters: { size: '320x240', every: 2, effect: 'none' },
        outputPath: 'outputs/beat/show.mp4'
      }
    ]) {
      const request = parseNativeExportRequest('easel_beatsync', fields)
      expect(request).toEqual({ ...fields, operation: 'beatsync.run' })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  })
  it('requires an explicit build aspect and rejects owner overrides', () => {
    for (const fields of [
      { mode: 'build', musicPath: 'inputs/pulses.wav', inputPaths: ['inputs/red.png'] },
      { mode: 'beats', musicPath: 'inputs/pulses.wav', workspacePath: '/other' },
      { mode: 'build', musicPath: 'inputs/pulses.wav', parameters: { size: '321x240' } }
    ]) {
      expect(() => parseNativeExportRequest('easel_beatsync', fields)).toThrow()
    }
  })
  it('accepts truthful registered replacement authority through the same public result contract', () => {
    const value = {
      kind: 'beat_sync',
      mode: 'beats',
      status: 'passed',
      sourceAuthority: 'registered/replacement/beat-detector.py',
      runtimeTools: {},
      executedCommands: [],
      originalReport: 'registered detector report',
      diagnostics: '',
      beats: [0, 0.5, 1],
      tempo: 120,
      usedFallback: false,
      artifacts: [],
      backend: { id: 'registered-replacement', capability: 'beatsync.run', sourceHashes: {} }
    }
    expect(
      easelContentResultSchema.parse({
        workspace: { name: 'bound' },
        module: 'easel.content',
        sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
        value
      }).value
    ).toEqual(value)
    expect(() =>
      parseNativeExportRequest('easel_beatsync', {
        mode: 'beats',
        musicPath: 'input.wav',
        sourceAuthority: value.sourceAuthority
      })
    ).toThrow()
  })
})
