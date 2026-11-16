import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original intro outro under the existing media owner', () => {
  it('accepts the public result from a registered replacement without a fabricated runtime version', () => {
    const sha = 'a'.repeat(64)
    const value = {
      kind: 'introoutro',
      mode: 'card',
      status: 'passed',
      sourceAuthority: 'replacement/card-adapter',
      runtimeTools: { ffmpeg: { path: '/tools/ffmpeg', sha256: sha } },
      executedCommands: [['/tools/ffmpeg']],
      originalReport: 'actual adapter report',
      diagnostics: '',
      inputInfo: {},
      outputInfo: { durationSeconds: 1, width: 320, height: 240, hasAudio: true, bytes: 1024 },
      sources: [],
      parameters: {},
      fontInfo: { path: '/fonts/font.ttc', sha256: sha },
      backend: {
        id: 'installed-replacement',
        capability: 'introoutro.run',
        sourceHashes: { adapter: sha }
      },
      artifacts: [
        { path: 'outputs/card.mp4', sha256: `sha256:${sha}`, bytes: 1024, mediaType: 'video/mp4' }
      ]
    }
    expect(
      easelContentResultSchema.parse({
        workspace: { name: 'workspace', path: '/workspace' },
        module: 'easel.content',
        sourceHashes: { 'persona.py': sha, 'templates.py': sha },
        value
      }).value
    ).toEqual(value)
  })
  it('advertises card and attach through the same workspace bound tool', () => {
    expect(nativeExportDefinitions.some((tool) => tool.name === 'easel_intro_outro')).toBe(true)
    for (const fields of [
      {
        mode: 'card',
        title: '本期主题',
        subtitle: '一起看',
        cta: '关注',
        parameters: { size: '320x240', duration: 1 },
        background: { kind: 'gradient', color: 'blue', color2: 'red' }
      },
      {
        mode: 'attach',
        mainPath: 'inputs/main.mp4',
        introPath: 'outputs/intro.mp4',
        parameters: { transition: 'fade', transDuration: 0.2 }
      },
      { mode: 'selftest' }
    ]) {
      const request = {
        ...fields,
        ...(fields.mode === 'selftest' ? {} : { outputPath: 'outputs/intro-outro/video.mp4' })
      }
      expect(parseNativeExportRequest('easel_intro_outro', request)).toEqual({
        operation: 'introoutro.run',
        ...request
      })
      expect(easelContentWriteSchema.parse({ operation: 'introoutro.run', ...request })).toEqual({
        operation: 'introoutro.run',
        ...request
      })
    }
  })
  it('rejects ambiguous backgrounds, malformed colors and caller owner overrides', () => {
    for (const extra of [
      { background: { kind: 'color', color: 'blue', path: 'inputs/b.png' } },
      { background: { kind: 'color', color: 'blue;null' } },
      { parameters: { size: '321x240' } },
      { parameters: { duration: 0 } },
      { workspacePath: '/tmp/other' },
      { backend: 'forged' }
    ]) {
      expect(() =>
        parseNativeExportRequest('easel_intro_outro', {
          mode: 'card',
          outputPath: 'outputs/card.mp4',
          ...extra
        })
      ).toThrow()
    }
  })
})
