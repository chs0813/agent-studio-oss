import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeExportDefinitions, parseNativeExportRequest } from './easel-native-export-requests'

describe('original cast and multi-voice timeline through the installed media owner', () => {
  it('exposes cast lifecycle, validation, estimates and real sequential/grouped synthesis', () => {
    expect(nativeExportDefinitions.some((d) => d.name === 'easel_dubbing')).toBe(true)
    const cases = [
      { mode: 'cast-init', title: '双人测试', outputPath: 'outputs/cast-0.json' },
      {
        mode: 'cast-add',
        castPath: 'outputs/cast-0.json',
        entry: { name: '苏晚', engine: 'edge', voice: 'zh-CN-XiaoxiaoNeural' },
        outputPath: 'outputs/cast-1.json'
      },
      { mode: 'cast-list', castPath: 'outputs/cast-1.json' },
      { mode: 'cast-check', castPath: 'outputs/cast-1.json' },
      {
        mode: 'validate',
        castPath: 'outputs/cast-1.json',
        linesPath: 'inputs/lines.json',
        groupOrder: [1, 2]
      },
      { mode: 'plan', castPath: 'outputs/cast-1.json', linesPath: 'inputs/lines.json' },
      {
        mode: 'shot-durations',
        linesPath: 'inputs/lines.json',
        groupOrder: [1, 2],
        actionDurations: { '2': 3 },
        gap: 0.2,
        minShot: 1.2,
        tail: 0.3
      },
      {
        mode: 'layout',
        castPath: 'outputs/cast-1.json',
        linesPath: 'inputs/lines.json',
        groupOrder: [1, 2],
        lineDurations: { '0': 2.5 },
        clipDurations: { '1': 8, '2': 3 }
      },
      {
        mode: 'dub',
        castPath: 'outputs/cast-1.json',
        linesPath: 'inputs/lines.json',
        gap: 0.4,
        outputPath: 'outputs/voice.mp3',
        allowEdge: true
      },
      {
        mode: 'grouped',
        castPath: 'outputs/cast-1.json',
        linesPath: 'inputs/lines.json',
        groupOrder: [1, 2],
        clipDurations: { '1': 8, '2': 3 },
        strict: true,
        allowEmpty: false,
        outputPath: 'outputs/grouped.mp3'
      },
      { mode: 'selftest' }
    ]
    for (const fields of cases) {
      const clean = Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined)
      )
      const request = { operation: 'dubbing.run', ...clean }
      expect(parseNativeExportRequest('easel_dubbing', clean)).toEqual(request)
      expect(easelContentWriteSchema.parse(request)).toEqual(request)
    }
  })
  it('rejects execution authority, secret/endpoint fields and invalid timeline controls', () => {
    const base = { mode: 'dub', castPath: 'inputs/cast.json', linesPath: 'inputs/lines.json' }
    for (const patch of [
      { agentId: 'foreign' },
      { workspacePath: '/foreign' },
      { apiKey: 'forbidden' },
      { executable: '/foreign' },
      { proxy: 'https://foreign' },
      { gap: -1 },
      { allowEdge: 'true' }
    ]) {
      expect(() => parseNativeExportRequest('easel_dubbing', { ...base, ...patch })).toThrow()
    }
    expect(() =>
      parseNativeExportRequest('easel_dubbing', {
        mode: 'cast-add',
        castPath: 'inputs/cast.json',
        entry: { name: 'A', engine: 'clone', provider: 'foreign', apiKey: 'forbidden' }
      })
    ).toThrow()
  })
})
