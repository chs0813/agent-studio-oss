import { describe, expect, it } from 'vitest'
import { imageOperationRequestSchema } from './image-operations'

describe('original image editing public operations', () => {
  const cases = [
    { operation: 'crop', box: [0, 0, 24, 12] },
    { operation: 'pad', ratio: '9:16' },
    { operation: 'convert', format: 'webp', outputPath: 'output.webp' },
    { operation: 'compress', maxKb: 20, outputPath: 'output.jpg' },
    { operation: 'watermark', text: 'Studio' },
    { operation: 'round', radiusPercent: 10 },
    { operation: 'thumbnail', size: 32 }
  ]
  it.each(cases)('exposes $operation with structured fields', (fields) => {
    expect(
      imageOperationRequestSchema.safeParse({
        inputPath: 'input.png',
        outputPath: 'output.png',
        ...fields
      }).success
    ).toBe(true)
  })
  it('supports multi-image collage without a synthetic single input', () => {
    expect(
      imageOperationRequestSchema.safeParse({
        operation: 'collage',
        inputPaths: ['one.png', 'two.png'],
        outputPath: 'collage.png',
        grid: '2x1'
      }).success
    ).toBe(true)
  })
  it.each([
    { operation: 'crop', box: [20, 0, 10, 12] },
    { operation: 'crop', width: 24 },
    { operation: 'pad', ratio: '1:0' },
    { operation: 'watermark' },
    { operation: 'collage', inputPaths: [], grid: '0x2' },
    { operation: 'thumbnail', size: 0 },
    { operation: 'convert', format: 'svg' },
    { operation: 'convert', format: 'webp', outputPath: 'wrong.png' },
    { operation: 'round', outputPath: 'wrong.jpg' },
    { operation: 'compress', quality: 5, maxKb: 20, outputPath: 'out.jpg' },
    { operation: 'round', radius: -1 },
    { operation: 'compress', maxKb: 0 },
    { operation: 'thumbnail', size: 32, workspace: '/another-owner' }
  ])('rejects invalid or owner-changing fields %j', (fields) => {
    expect(
      imageOperationRequestSchema.safeParse({
        inputPath: 'input.png',
        outputPath: 'output.png',
        ...fields
      }).success
    ).toBe(false)
  })
})
