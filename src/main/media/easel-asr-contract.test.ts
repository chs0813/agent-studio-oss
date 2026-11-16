import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original timed ASR under the current media owner', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'shares explicit JSON word timing requests for the %s contract',
    () => {
      const input = {
        mode: 'transcribe',
        inputPath: 'inputs/english.flac',
        format: 'json',
        model: 'base',
        language: 'en',
        wordTimestamps: true
      }
      const request = parseNativeExportRequest('easel_asr', input)
      expect(request).toEqual({ operation: 'asr.run', ...input })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  )
  it('requires explicit JSON word timing and rejects ambiguous or non-boolean flags', () => {
    for (const input of [
      { mode: 'transcribe', inputPath: 'voice.wav', wordTimestamps: true },
      { mode: 'transcribe', inputPath: 'voice.wav', format: 'srt', wordTimestamps: true },
      { mode: 'transcribe', inputPath: 'voice.wav', format: 'json', wordTimestamps: 'true' },
      { mode: 'info', wordTimestamps: true }
    ]) {
      expect(() => parseNativeExportRequest('easel_asr', input)).toThrow()
    }
  })
  it('exposes original transcription formats and controls without caller runtime ownership', () => {
    expect(nativeExportDefinitions.some((entry) => entry.name === 'easel_asr')).toBe(true)
    for (const format of ['srt', 'ass', 'txt', 'json']) {
      const fields = {
        mode: 'transcribe',
        inputPath: 'inputs/voice.mp3',
        format,
        model: 'base',
        language: 'zh',
        device: 'cpu',
        computeType: 'int8',
        maxLineChars: 18,
        beamSize: 5,
        resolution: '1080x1920'
      }
      const request = parseNativeExportRequest('easel_asr', fields)
      expect(request).toEqual({ operation: 'asr.run', ...fields })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
    for (const mode of ['info', 'selftest']) {
      expect(parseNativeExportRequest('easel_asr', { mode })).toEqual({
        operation: 'asr.run',
        mode
      })
    }
  })
  it('exposes contained hard subtitle reuse from the original skill', () => {
    expect(
      parseNativeExportRequest('easel_asr', {
        mode: 'burn',
        inputPath: 'inputs/video.mp4',
        subtitlePath: 'outputs/video.ass',
        outputPath: 'outputs/burnt.mp4'
      })
    ).toEqual({
      operation: 'asr.run',
      mode: 'burn',
      inputPath: 'inputs/video.mp4',
      subtitlePath: 'outputs/video.ass',
      outputPath: 'outputs/burnt.mp4'
    })
  })
  it('rejects ownership, network, secret and invalid numeric overrides', () => {
    const base = { mode: 'transcribe', inputPath: 'inputs/voice.mp3' }
    for (const fields of [
      { workspacePath: '/other' },
      { agentId: 'other' },
      { apiKey: 'forbidden' },
      { modelPath: '/other/model' },
      { model: '../base' },
      { download: true },
      { format: 'vtt' },
      { maxLineChars: 0 },
      { beamSize: 0 },
      { beamSize: 1.5 },
      { resolution: '0x1080' },
      { language: 'https://other' }
    ]) {
      expect(() => parseNativeExportRequest('easel_asr', { ...base, ...fields })).toThrow()
    }
    expect(() =>
      parseNativeExportRequest('easel_asr', { mode: 'info', inputPath: 'voice.mp3' })
    ).toThrow()
  })
})
