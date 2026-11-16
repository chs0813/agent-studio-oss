import { expect, it } from 'vitest'
import { imageOperationRequestSchema } from './image-operations'

it('keeps original photo layout defaults and accepts each exact input count', () => {
  const request = {
    operation: 'photo-collage',
    outputPath: 'out.png',
    layout: '2v',
    inputPaths: ['a.png', 'b.png']
  }
  expect(imageOperationRequestSchema.parse(request)).toMatchObject({
    width: 900,
    height: 1200,
    gap: 12,
    background: '#FFFFFF'
  })
  for (const [layout, count] of [
    ['2v', 2],
    ['2h', 2],
    ['3', 3],
    ['4', 4]
  ] as const) {
    expect(
      imageOperationRequestSchema.safeParse({
        ...request,
        layout,
        inputPaths: Array.from({ length: count }, (_, i) => `${i}.png`)
      }).success
    ).toBe(true)
  }
  expect(imageOperationRequestSchema.safeParse({ ...request, layout: '3' }).success).toBe(false)
  expect(imageOperationRequestSchema.safeParse({ ...request, quality: 10 }).success).toBe(false)
})
