import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { parseNativeExportRequest, nativeExportDefinitions } from './easel-native-export-requests'

const sha = 'a'.repeat(64)
describe('speech through the existing content facade', () => {
  it('advertises and parses speech, online voices and selftest without host overrides', () => {
    expect(nativeExportDefinitions.some((tool) => tool.name === 'easel_speech')).toBe(true)
    for (const fields of [
      {
        mode: 'speak',
        text: '旁白',
        outputPath: 'outputs/voice.mp3',
        parameters: { engine: 'edge', rate: '-25%' }
      },
      { mode: 'voices', parameters: { all: true } },
      { mode: 'selftest' }
    ]) {
      const request = parseNativeExportRequest('easel_speech', fields)
      expect(request).toEqual({ ...fields, operation: 'tts.run' })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
    expect(() =>
      parseNativeExportRequest('easel_speech', { mode: 'speak', text: 'x', workspace: '/other' })
    ).toThrow()
    expect(() =>
      parseNativeExportRequest('easel_speech', {
        mode: 'speak',
        text: 'x',
        parameters: { apiKey: 'secret' }
      })
    ).toThrow()
  })
  it('accepts registered replacement provenance only on speech results', () => {
    const envelope = {
      workspace: { name: 'bound' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': sha, 'templates.py': sha, 'providers/replacement.py': sha },
      value: {
        kind: 'speech',
        mode: 'voices',
        status: 'passed',
        artifacts: [],
        runtimeTools: {},
        executedCommands: [],
        originalReport: 'actual voices',
        diagnostics: '',
        backend: {
          id: 'replacement',
          capability: 'tts.run',
          sourceHashes: { 'providers/replacement.py': sha }
        }
      }
    }
    expect(easelContentResultSchema.parse(envelope)).toEqual(envelope)
    expect(
      easelContentResultSchema.safeParse({
        ...envelope,
        value: { kind: 'selection', selected: null }
      }).success
    ).toBe(false)
    expect(
      easelContentResultSchema.safeParse({
        ...envelope,
        sourceHashes: { ...envelope.sourceHashes, 'providers/replacement.py': 'invalid' }
      }).success
    ).toBe(false)
  })
})
