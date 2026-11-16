import { describe, expect, it } from 'vitest'
import { easelContentReadSchema } from './easel-content-requests'

describe('Shared text request contract', () => {
  it('admits empty input and workspace files, but exactly one input', () => {
    expect(easelContentReadSchema.parse({ operation: 'text.count', text: '' })).toEqual({
      operation: 'text.count',
      text: ''
    })
    expect(
      easelContentReadSchema.safeParse({ operation: 'text.count', path: 'outputs/post.txt' })
        .success
    ).toBe(true)
    for (const input of [{}, { text: 'draft', path: 'post.txt' }]) {
      expect(easelContentReadSchema.safeParse({ operation: 'text.count', ...input }).success).toBe(
        false
      )
    }
  })
  it('preserves original zero target and supplies the original default metric/tolerance', () => {
    expect(easelContentReadSchema.parse({ operation: 'text.check', text: '', target: 0 })).toEqual({
      operation: 'text.check',
      text: '',
      target: 0,
      metric: 'social_count',
      tolerance: 0.05
    })
    for (const fields of [
      { target: true },
      { target: -1 },
      { target: 1.2 },
      { target: 10, tolerance: Number.NaN },
      { target: 10, tolerance: -0.1 },
      { target: 10, metric: 'en_words' }
    ]) {
      expect(
        easelContentReadSchema.safeParse({ operation: 'text.check', text: 'copy', ...fields })
          .success
      ).toBe(false)
    }
  })
})
