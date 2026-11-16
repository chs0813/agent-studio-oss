import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { parseNativeExportRequest, nativeExportDefinitions } from './easel-native-export-requests'

describe('original reframe under the existing media owner', () => {
  it('requires a ratio and exposes all original strategies and dimensions', () => {
    expect(nativeExportDefinitions.some((entry) => entry.name === 'easel_reframe')).toBe(true)
    for (const ratio of ['9:16', '16:9', '1:1', '4:5', '3:4', '4:3', '21:9']) {
      for (const strategy of ['blur', 'crop', 'smart']) {
        const fields = {
          mode: 'reframe',
          inputPath: 'inputs/prior.mp4',
          ratio,
          strategy,
          parameters: { size: '251x333', focusX: 0, focusY: 1, blurSigma: 0 }
        }
        const request = parseNativeExportRequest('easel_reframe', fields)
        expect(request).toEqual({ operation: 'reframe.run', ...fields })
        expect(easelContentWriteSchema.parse(request)).toEqual(request)
      }
    }
    expect(parseNativeExportRequest('easel_reframe', { mode: 'selftest' })).toEqual({
      operation: 'reframe.run',
      mode: 'selftest'
    })
  })
  it('rejects owner overrides, ambiguous strategies and filter injection', () => {
    const base = { mode: 'reframe', inputPath: 'inputs/prior.mp4', ratio: '9:16' }
    for (const fields of [
      { ratio: '2:1' },
      { ratio: undefined },
      { strategy: 'track' },
      { parameters: { size: '0x0' } },
      { parameters: { focusX: 1.1 } },
      { parameters: { blurSigma: 1025 } },
      { parameters: { size: '320x240;null' } },
      { workspacePath: '/other' },
      { backend: 'other' }
    ]) {
      expect(() => parseNativeExportRequest('easel_reframe', { ...base, ...fields })).toThrow()
    }
    expect(() =>
      parseNativeExportRequest('easel_reframe', { mode: 'selftest', ratio: '1:1' })
    ).toThrow()
  })
})
