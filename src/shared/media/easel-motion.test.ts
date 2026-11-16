import { expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelMotionInputSchema } from './easel-motion'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

it('validates public motion requests with a real render budget', () => {
  const input = { projectPath: 'motion', outputPath: 'outputs/motion.mp4' }
  const request = easelContentWriteSchema.parse({ ...input, operation: 'motion.render' })
  expect(request).toMatchObject({ fps: 30, quality: 'standard' })
  expect(easelProductionTimeoutMs(request)).toBeGreaterThan(1_590_000)
  expect(
    easelMotionInputSchema.safeParse({
      ...input,
      renderer: 'remotion',
      compositionId: 'CardA',
      entryPoint: 'src/index.tsx'
    }).success
  ).toBe(true)
  expect(easelMotionInputSchema.safeParse({ ...input, renderer: 'remotion' }).success).toBe(false)
  for (const fields of [
    { fps: 0 },
    { fps: true },
    { quality: 'invalid' },
    { outputPath: 'source.mp4' },
    { outputPath: 'outputs/video.webm' },
    { endpoint: 'https://example.invalid' },
    { key: 'caller-key' }
  ]) {
    expect(easelMotionInputSchema.safeParse({ ...input, ...fields }).success).toBe(false)
  }
})
