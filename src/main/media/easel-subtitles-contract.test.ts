import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original subtitle processing under the installed media owner', () => {
  it('exposes original parse/extract/merge/build/convert/burn/selftest controls', () => {
    expect(nativeExportDefinitions.some((entry) => entry.name === 'easel_subtitles')).toBe(true)
    const cases = [
      { mode: 'parse', inputPath: 'inputs/source.srt' },
      { mode: 'extract', inputPath: 'inputs/source.ass', outputPath: 'outputs/lines.txt' },
      {
        mode: 'merge',
        inputPath: 'inputs/source.vtt',
        translationPath: 'inputs/en.txt',
        format: 'ass',
        order: 'trans-top',
        transOnly: false,
        font: 'Noto Sans CJK SC',
        outputPath: 'outputs/bilingual.ass'
      },
      {
        mode: 'build',
        jsonPath: 'inputs/cues.json',
        format: 'vtt',
        transOnly: true,
        outputPath: 'outputs/trans.vtt'
      },
      {
        mode: 'convert',
        inputPath: 'inputs/source.ssa',
        format: 'srt',
        outputPath: 'outputs/result.srt'
      },
      {
        mode: 'burn',
        inputPath: 'inputs/source.mp4',
        subtitlePath: 'outputs/bilingual.ass',
        soft: true,
        language: 'eng',
        outputPath: 'outputs/soft.mp4'
      },
      {
        mode: 'burn',
        inputPath: 'inputs/source.mp4',
        subtitlePath: 'outputs/bilingual.srt',
        forceStyle: 'Fontsize=24,PrimaryColour=&H00FFFFFF',
        fontDir: 'inputs/fonts',
        outputPath: 'outputs/hard.mp4'
      },
      { mode: 'selftest' }
    ]
    for (const fields of cases) {
      const request = { operation: 'subtitles.run', ...fields }
      expect(parseNativeExportRequest('easel_subtitles', fields)).toEqual(request)
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  })
  it('rejects caller ownership and secret/process overrides', () => {
    for (const fields of [
      { workspacePath: '/other' },
      { agentId: 'other' },
      { apiKey: 'forbidden' },
      { executable: '/other' },
      { targetLanguage: 'en' },
      { soft: true },
      { format: 'pdf' },
      { order: 'random' },
      { font: 'A\nInjected' }
    ]) {
      expect(() =>
        parseNativeExportRequest('easel_subtitles', {
          mode: 'merge',
          inputPath: 'inputs/a.srt',
          translationPath: 'inputs/en.txt',
          ...fields
        })
      ).toThrow()
    }
    expect(() =>
      parseNativeExportRequest('easel_subtitles', { mode: 'build', jsonPath: '-' })
    ).toThrow()
    expect(() =>
      parseNativeExportRequest('easel_subtitles', {
        mode: 'burn',
        inputPath: 'inputs/a.mp4',
        subtitlePath: 'outputs/a.srt',
        forceStyle: "Fontsize=24':movie=evil"
      })
    ).toThrow()
  })
})
