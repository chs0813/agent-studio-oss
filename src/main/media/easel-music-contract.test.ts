import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('music through the existing content facade', () => {
  it('uses explicit provider and offline check without promising API access', () => {
    expect(nativeExportDefinitions.some((tool) => tool.name === 'easel_music')).toBe(true)
    for (const fields of [
      { mode: 'check', provider: 'minimax' },
      {
        mode: 'generate',
        provider: 'minimax',
        prompt: 'Instrumental intro',
        parameters: { instrumental: true },
        outputPath: 'outputs/music.mp3'
      },
      {
        mode: 'generate',
        provider: 'minimax',
        lyrics: '[Verse]\nA small song',
        parameters: { instrumental: false, format: 'wav' }
      }
    ]) {
      const request = parseNativeExportRequest('easel_music', fields)
      expect(request).toEqual({ ...fields, operation: 'music.run' })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  })
  it('accepts the real offline music envelope through the public result contract', () => {
    const envelope = {
      workspace: { name: 'isolated' },
      module: 'easel.content',
      sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
      value: {
        kind: 'music',
        status: 'passed',
        mode: 'check',
        provider: 'minimax',
        model: 'music-3.0-free',
        keyConfigured: true,
        accessVerified: false,
        endpoint: 'https://api.minimax.cn/v1/music_generation',
        configurationAuthority: 'execution-host environment or canonical provider vault',
        backend: { id: 'minimax-music', capability: 'music.run', sourceHashes: {} },
        artifacts: []
      }
    }
    expect(easelContentResultSchema.parse(envelope)).toEqual(envelope)
    expect(() =>
      easelContentResultSchema.parse({
        ...envelope,
        value: { ...envelope.value, accessVerified: true }
      })
    ).toThrow()
  })
  it('accepts the protocol fixture generated audio envelope without certifying real music', () => {
    const value = {
      kind: 'music',
      status: 'passed',
      mode: 'generate',
      provider: 'minimax',
      providerReceipt: {
        endpoint: 'https://api.minimax.cn/v1/music_generation',
        model: 'music-3.0-free',
        httpStatus: 200,
        providerStatus: 0,
        requestedInstrumental: true,
        outputTransport: 'hex'
      },
      implementationSha256: 'a'.repeat(64),
      runtimeTools: { ffprobe: { path: '/installed/ffprobe', sha256: 'c'.repeat(64) } },
      outputInfo: { durationSeconds: 2, codec: 'pcm_s16le', sampleRate: 44100, channels: 1 },
      backend: { id: 'minimax-music', capability: 'music.run', sourceHashes: {} },
      artifacts: [
        {
          path: 'outputs/protocol.wav',
          sha256: `sha256:${'b'.repeat(64)}`,
          bytes: 100,
          mediaType: 'audio/wav'
        }
      ]
    }
    expect(
      easelContentResultSchema.parse({
        workspace: { name: 'fixture' },
        module: 'easel.content',
        sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
        value
      }).value
    ).toEqual(value)
  })
  it('rejects credential, host and unregistered provider overrides', () => {
    for (const fields of [
      { mode: 'check', provider: 'minimax', apiKey: 'never-forward' },
      { mode: 'check', provider: 'minimax', workspace: '/elsewhere' },
      { mode: 'check', provider: 'minimax', parameters: { endpoint: 'https://other.invalid' } },
      { mode: 'check', provider: 'suno-compatible' },
      { mode: 'generate', provider: 'minimax', prompt: 'a track' }
    ]) {
      expect(() => parseNativeExportRequest('easel_music', fields)).toThrow()
    }
  })
})
