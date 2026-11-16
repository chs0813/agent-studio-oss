import { describe, expect, it } from 'vitest'
import { imageOperationRequestSchema } from './image-operations'

const base = { operation: 'meme', inputPath: 'input.png', outputPath: 'outputs/meme.png' }

describe('original meme image operation', () => {
  it('supports all three layouts and original bar text fallback', () => {
    for (const layout of ['overlay', 'top-bar', 'bottom-bar']) {
      expect(imageOperationRequestSchema.parse({ ...base, layout, top: '开会了' })).toMatchObject({
        ...base,
        layout,
        top: '开会了'
      })
    }
    expect(
      imageOperationRequestSchema.parse({
        ...base,
        layout: 'bottom-bar',
        caption: 'Keep this Case',
        barColor: 'black',
        textColor: 'white',
        noUpper: true,
        stroke: 0,
        fontPath: 'fonts/cjk.ttc'
      })
    ).toMatchObject({ caption: 'Keep this Case', noUpper: true, stroke: 0 })
  })
  it('refuses absent overlay text, invalid layout or stroke, and extra authority fields', () => {
    for (const request of [
      base,
      { ...base, caption: 'not an overlay caption' },
      { ...base, top: 'text', layout: 'unknown' },
      { ...base, top: 'text', stroke: -1 },
      { ...base, top: 'text', workspace: '/other' }
    ]) {
      expect(imageOperationRequestSchema.safeParse(request).success).toBe(false)
    }
  })
})
