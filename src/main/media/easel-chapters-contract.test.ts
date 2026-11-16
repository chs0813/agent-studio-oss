import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original video chapters under the existing timed ASR and media owner', () => {
  const fields = {
    inputPath: 'inputs/video.mp4',
    transcriptPath: 'outputs/transcript.json',
    platform: 'youtube',
    topic: 'tutorial',
    chapters: [
      { start: 0, title: '明确本次教程目标' },
      { start: 12.4, title: '演示音频处理步骤' },
      { start: 25.1, title: '检查字幕产物时间' }
    ]
  }
  it('exposes role-authored topic boundaries with original three delivery files', () => {
    expect(nativeExportDefinitions.some((entry) => entry.name === 'easel_chapters')).toBe(true)
    expect(parseNativeExportRequest('easel_chapters', fields)).toEqual({
      operation: 'chapters.write',
      ...fields
    })
    expect(easelContentWriteSchema.parse({ operation: 'chapters.write', ...fields })).toEqual({
      operation: 'chapters.write',
      ...fields
    })
  })
  it('rejects identity/process overrides and malformed chapter records', () => {
    for (const patch of [
      { agentId: 'foreign' },
      { executable: '/foreign' },
      { apiKey: 'foreign' },
      { platform: 'unsupported' },
      { chapters: [{ start: -1, title: '明确本次教程目标' }] },
      { chapters: [{ start: 0, title: 'Injected\nline' }] },
      { chapters: [{ start: 0, title: '短' }] },
      { chapters: [{ start: 0, title: '明确本次教程目标', end: 12 }] }
    ]) {
      expect(() => parseNativeExportRequest('easel_chapters', { ...fields, ...patch })).toThrow()
    }
  })
})
