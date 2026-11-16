import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelMaterialInventoryResultSchema } from './easel-material-inventory'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

describe('original material intake public boundary', () => {
  const request = {
    operation: 'xhs.run',
    mode: 'materials',
    materialPaths: ['inputs/photo.png', 'inputs/clip.mp4']
  }
  it('uses the existing note entry with workspace-only files and the same import batch size', () => {
    expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
    expect(
      easelContentWriteSchema.safeParse({ ...request, outputDirectory: 'outputs/intake' }).success
    ).toBe(true)
    for (const invalid of [
      { materialPaths: [] },
      { materialPaths: Array(51).fill('a.png') },
      { materialPaths: ['/private/secret.json'] },
      { materialPaths: ['../outside.png'] },
      { materialPaths: ['https://host/video.mp4'] },
      { outputDirectory: 'inputs/overwrite' },
      { framesPerVideo: 301 },
      { framesPerVideo: -1 },
      { framesPerVideo: 1.5 },
      { key: 'not-a-supported-input' }
    ]) {
      expect(easelContentWriteSchema.safeParse({ ...request, ...invalid }).success).toBe(false)
    }
    expect(easelProductionTimeoutMs(request)).toBe(510_000)
    expect(easelProductionTimeoutMs({ ...request, framesPerVideo: 0 })).toBe(150_000)
    expect(easelProductionTimeoutMs({ ...request, framesPerVideo: 12 })).toBe(870_000)
    expect(easelProductionTimeoutMs({ ...request, materialPaths: Array(50).fill('a.mp4') })).toBe(
      10_590_000
    )
  })

  it('keeps description and semantic analysis unfilled and rejects fabricated or missing-frame results', () => {
    const result = {
      kind: 'material_inventory',
      status: 'prepared',
      analysisStatus: 'unverified',
      outputDirectory: 'outputs/intake',
      materials: [
        {
          id: 'm001',
          path: 'inputs/clip.mp4',
          kind: 'video',
          size_bytes: 100,
          caption: '',
          usage: '',
          strategy: '',
          duration_sec: 1,
          width: 120,
          height: 160,
          frames: Array.from(
            { length: 6 },
            (_, i) => `outputs/intake/frames/m001/source_f0${i + 1}.jpg`
          )
        }
      ],
      artifacts: [
        {
          path: 'outputs/intake/materials.json',
          bytes: 100,
          sha256: `sha256:${'a'.repeat(64)}`,
          mediaType: 'application/json'
        }
      ],
      inputHashes: { 'inputs/clip.mp4': 'a'.repeat(64) },
      sourceHashes: {},
      runtimeTools: {}
    }
    expect(easelMaterialInventoryResultSchema.safeParse(result).success).toBe(true)
    expect(
      easelMaterialInventoryResultSchema.safeParse({ ...result, framesPerVideo: 6 }).success
    ).toBe(true)
    expect(
      easelMaterialInventoryResultSchema.safeParse({ ...result, framesPerVideo: 12 }).success
    ).toBe(false)
    expect(
      easelMaterialInventoryResultSchema.safeParse({
        ...result,
        framesPerVideo: 0,
        materials: [{ ...result.materials[0], frames: [] }]
      }).success
    ).toBe(true)
    expect(
      easelMaterialInventoryResultSchema.safeParse({
        ...result,
        framesPerVideo: 300,
        materials: [
          { ...result.materials[0], frames: Array(300).fill('outputs/intake/frame.jpg') },
          {
            ...result.materials[0],
            id: 'm002',
            frames: Array(300).fill('outputs/intake/frame2.jpg')
          }
        ]
      }).success
    ).toBe(false)
    expect(
      easelMaterialInventoryResultSchema.safeParse({ ...result, analysisStatus: 'passed' }).success
    ).toBe(false)
    for (const change of [
      { caption: 'pretend vision description' },
      { frames: ['outputs/one.jpg'] },
      { path: '../escape' }
    ]) {
      expect(
        easelMaterialInventoryResultSchema.safeParse({
          ...result,
          materials: [{ ...result.materials[0], ...change }]
        }).success
      ).toBe(false)
    }
  })
})
