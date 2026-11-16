import { describe, expect, it } from 'vitest'
import { easelClipifyInputSchema } from '../../shared/media/easel-clipify'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { parseNativeExportRequest, nativeExportDefinitions } from './easel-native-export-requests'
import { easelProductionTimeoutMs } from '../../shared/media/easel-production-timeouts'

describe('shared Clipify original helper and video contracts', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'uses the same closed workspace request for %s without provider overrides',
    () => {
      const cases = [
        { mode: 'analyze', leftMotionPath: 'inputs/left.txt', rightMotionPath: 'inputs/right.txt' },
        { mode: 'pan', segmentsPath: 'inputs/segments.json', leftX: 0, rightX: 1312 },
        { mode: 'captions', transcriptPath: 'inputs/actual-words.json', style: 'karaoke' },
        {
          mode: 'align',
          clipPcmPath: 'inputs/clip.pcm',
          sourcePcmPath: 'inputs/window.pcm',
          windowOffsetSeconds: 12.3456
        },
        { mode: 'probe', inputPath: 'inputs/clip.mp4' },
        { mode: 'render', inputPath: 'inputs/clip.mp4', format: '1:1', layout: 'center' }
      ]
      for (const value of cases) {
        const request = parseNativeExportRequest('easel_clipify', value)
        expect(request).toEqual({ operation: 'clipify.run', ...value })
        expect(easelContentWriteSchema.parse(request)).toEqual(request)
        expect(easelProductionTimeoutMs(request)).toBe(
          value.mode === 'render' ? 1_500_000 : value.mode === 'probe' ? 150_000 : 180_000
        )
      }
    }
  )
  it('advertises actual video modes and rejects identity and service overrides', () => {
    expect(nativeExportDefinitions.find((tool) => tool.name === 'easel_clipify')).toBeDefined()
    const base = { mode: 'captions', transcriptPath: 'inputs/asr.json' }
    for (const fields of [
      { workspacePath: '/other' },
      { agentId: 'other' },
      { model: 'other' },
      { apiKey: 'not-accepted' },
      { endpoint: 'https://other' },
      { download: true },
      { style: 'fake' }
    ]) {
      expect(() => easelClipifyInputSchema.parse({ ...base, ...fields })).toThrow()
    }
    expect(() =>
      easelClipifyInputSchema.parse({ mode: 'render', inputPath: 'inputs/video.mp4' })
    ).toThrow()
    expect(() =>
      easelClipifyInputSchema.parse({
        mode: 'pan',
        segmentsPath: 'input.json',
        leftX: -1,
        rightX: 4
      })
    ).toThrow()
    expect(() =>
      easelClipifyInputSchema.parse({
        mode: 'analyze',
        leftMotionPath: 'a',
        rightMotionPath: 'b',
        minDuration: 0
      })
    ).toThrow()
  })
  it('requires calibrated ROI pairs, original layouts and local subtitle choices', () => {
    const center = { mode: 'render', inputPath: 'inputs/clip.mp4', format: '1:1', layout: 'center' }
    const roi = { x: 0, y: 0, width: 100, height: 60 }
    for (const fields of [
      { format: '4:3' },
      { layout: 'pan' },
      { style: 'opus' },
      { transcriptPath: 'actual.json' },
      { leftMouth: roi },
      { minDuration: 1 }
    ]) {
      expect(() => easelClipifyInputSchema.parse({ ...center, ...fields })).toThrow()
    }
    expect(() =>
      easelClipifyInputSchema.parse({ mode: 'probe', inputPath: 'clip.mp4', leftMouth: roi })
    ).toThrow()
    const split = {
      ...center,
      format: '9:16',
      layout: 'split',
      leftMouth: roi,
      rightMouth: roi,
      leftTile: roi,
      rightTile: roi,
      transcriptPath: 'actual.json',
      style: 'opus'
    }
    expect(
      easelContentWriteSchema.parse(parseNativeExportRequest('easel_clipify', split))
    ).toMatchObject(split)
  })
})
