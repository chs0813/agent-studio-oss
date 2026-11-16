import { describe, expect, it } from 'vitest'
import { imageOperationRequestSchema } from './image-operations'

const request = {
  operation: 'photo-text',
  inputPath: 'photo.png',
  outputPath: 'outputs/card.png',
  text: '把材料讲清楚'
}
describe('original photo text contract', () => {
  it('keeps original layout and encoding defaults without a pretend quality option', () => {
    expect(imageOperationRequestSchema.parse(request)).toEqual({
      ...request,
      position: 'bottom',
      size: 72,
      padding: 48,
      color: '#FFFFFF',
      background: '#000000AA',
      fit: '3:4'
    })
    expect(
      imageOperationRequestSchema.safeParse({ ...request, fit: '', background: '' }).success
    ).toBe(true)
    expect(imageOperationRequestSchema.safeParse({ ...request, quality: 70 }).success).toBe(false)
  })
  it.each([{ position: 'left' }, { fit: '0:4' }, { color: 'white' }, { text: '' }])(
    'rejects %j',
    (extra) => {
      expect(imageOperationRequestSchema.safeParse({ ...request, ...extra }).success).toBe(false)
    }
  )
})
