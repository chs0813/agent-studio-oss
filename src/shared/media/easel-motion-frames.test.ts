import { expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelMotionFramesInputSchema } from './easel-motion-frames'
import { easelProductionTimeoutMs } from './easel-production-timeouts'
import { easelOpenProductionArtifactSchema } from './easel-production-records'

const input = { projectPath: 'react', compositionId: 'Exact', outputPath: 'outputs/frames.json' }
it('preserves original cut ±4 frame semantics and the full host rendering budget', () => {
  const request = easelContentWriteSchema.parse({
    ...input,
    operation: 'motion.frames',
    cuts: [15]
  })
  expect(request).toMatchObject({ renderer: 'remotion', span: 4, cuts: [15] })
  expect(request).not.toHaveProperty('fps')
  expect(easelMotionFramesInputSchema.safeParse({ ...input, cuts: [15], span: 0 }).success).toBe(
    true
  )
  expect(easelMotionFramesInputSchema.safeParse({ ...input, cuts: [15], span: -4 }).success).toBe(
    true
  )
  expect(easelProductionTimeoutMs(request)).toBe(1_650_000)
  expect(easelMotionFramesInputSchema.parse({ ...input, frames: [0], cuts: [4] }).frames).toEqual([
    0
  ])
})

it('lets recorded artifact indices above240 reach the existing real record bounds check', () => {
  const input = { id: 'a'.repeat(32), index: 241 }
  expect(easelOpenProductionArtifactSchema.parse(input)).toEqual(input)
  expect(easelOpenProductionArtifactSchema.safeParse({ ...input, index: -1 }).success).toBe(false)
  expect(easelOpenProductionArtifactSchema.safeParse({ ...input, index: 1.5 }).success).toBe(false)
})
it.each([
  {},
  { frames: [] },
  { cuts: [3] },
  { frames: [-1] },
  { frames: [1.5] },
  { frames: [true] },
  { frames: [Number.MAX_SAFE_INTEGER + 1] },
  { frames: [0], span: true },
  { frames: [0], fps: 30 },
  { frames: [0], renderer: 'hyperframes' },
  { frames: [0], outputPath: 'outputs/movie.mp4' },
  { frames: [0], endpoint: 'https://example.invalid' },
  { frames: [0], key: 'caller-key' },
  { frames: [0], quality: 'high' },
  { frames: [0], operation: 'motion.render' }
])('rejects invalid frames and caller runtime overrides: %j', (fields) => {
  expect(easelMotionFramesInputSchema.safeParse({ ...input, ...fields }).success).toBe(false)
})
