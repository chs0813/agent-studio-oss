import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original highlights under the existing native media owner', () => {
  it('routes candidates, file and inline cuts, and selftest through one installed capability', () => {
    expect(nativeExportDefinitions.some((entry) => entry.name === 'easel_highlights')).toBe(true)
    for (const fields of [
      { mode: 'energy', inputPath: 'inputs/live.mp4', top: 2, clipLength: 4, minGap: 3 },
      { mode: 'cut', inputPath: 'inputs/live.mp4', segmentsPath: 'outputs/candidates.json' },
      {
        mode: 'cut',
        inputPath: 'inputs/live.mp4',
        segments: [{ start: -1, end: 2, label: '开场', score: 0.8 }],
        pad: 0,
        reframeRatio: '9:16',
        reframeMode: 'smart',
        outputDir: 'outputs/highlights'
      },
      { mode: 'selftest' }
    ]) {
      const request = parseNativeExportRequest('easel_highlights', fields)
      expect(request).toEqual({ operation: 'highlights.run', ...fields })
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  })
  it('rejects ambiguous segment sources, invalid numbers and owner overrides', () => {
    const cut = { mode: 'cut', inputPath: 'inputs/live.mp4', segments: [{ start: 0, end: 2 }] }
    for (const fields of [
      { segmentsPath: 'other.json' },
      { segments: [] },
      { segments: undefined },
      { segments: [{ start: Number.NaN, end: 2 }] },
      { segments: [{ start: 0, end: 2, file: '/other' }] },
      { pad: -1 },
      { reframeRatio: '2:1' },
      { reframeMode: 'track' },
      { workspacePath: '/other' },
      { agentId: 'other' },
      { backend: 'other' }
    ]) {
      expect(() => parseNativeExportRequest('easel_highlights', { ...cut, ...fields })).toThrow()
    }
    for (const fields of [{ top: 0 }, { clipLength: 0 }, { minGap: -1 }, { top: 1.5 }]) {
      expect(() =>
        parseNativeExportRequest('easel_highlights', {
          mode: 'energy',
          inputPath: 'inputs/live.mp4',
          ...fields
        })
      ).toThrow()
    }
    expect(() =>
      parseNativeExportRequest('easel_highlights', { mode: 'selftest', top: 1 })
    ).toThrow()
  })
})
