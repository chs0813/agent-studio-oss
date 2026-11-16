import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original voice cloning through registered media owner', () => {
  it('exposes explicit provider checks, enrollment review, enrollment and original synthesis', () => {
    expect(nativeExportDefinitions.some((d) => d.name === 'easel_voice_clone')).toBe(true)
    for (const fields of [
      { mode: 'providers' },
      { mode: 'check', provider: 'minimax' },
      { mode: 'selftest' },
      {
        mode: 'enroll-plan',
        provider: 'minimax',
        samplePath: 'inputs/own.wav',
        name: 'StudioVoice001',
        outputPath: 'outputs/enroll-plan.json'
      },
      {
        mode: 'enroll',
        provider: 'minimax',
        samplePath: 'inputs/own.wav',
        name: 'StudioVoice001',
        outputPath: 'outputs/voice.json'
      },
      {
        mode: 'enroll',
        provider: 'dashscope',
        sampleUrl: 'https://example.org/own.wav',
        name: 'own',
        outputPath: 'outputs/voice.json'
      },
      {
        mode: 'clone',
        provider: 'minimax',
        voiceId: 'StudioVoice001',
        text: '公开验收台词',
        emotion: '惊讶',
        speed: 1.1,
        model: 'speech-2.8-hd',
        outputPath: 'outputs/voice.mp3'
      },
      {
        mode: 'clone',
        provider: 'fish-audio',
        samplePath: 'inputs/own.wav',
        sampleText: '参考文字',
        text: '公开验收台词',
        outputPath: 'outputs/voice.wav'
      }
    ]) {
      const request = parseNativeExportRequest('easel_voice_clone', fields)
      expect(request.operation).toBe('voice.clone')
      expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
    }
  })
  it('rejects credential and execution overrides and incomplete business inputs', () => {
    for (const fields of [
      { mode: 'check', provider: 'minimax', apiKey: 'caller-key' },
      { mode: 'check', provider: 'minimax', envFile: '/tmp/key.env' },
      { mode: 'clone', provider: 'edge', text: '文本' },
      { mode: 'clone', provider: 'minimax', text: '', voiceId: 'voice' },
      { mode: 'clone', provider: 'minimax', text: '文本', voiceId: 'voice', speed: -1 },
      { mode: 'enroll', provider: 'gemini', samplePath: 'inputs/own.wav' },
      {
        mode: 'enroll',
        provider: 'dashscope',
        sampleUrl: 'http://localhost/own.wav',
        outputPath: 'outputs/voice.json'
      }
    ]) {
      expect(() => parseNativeExportRequest('easel_voice_clone', fields)).toThrow()
    }
  })
})
