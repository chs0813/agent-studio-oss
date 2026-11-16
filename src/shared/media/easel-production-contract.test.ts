import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'

describe('Easel production public request entry', () => {
  it.each([
    { operation: 'shortvideo.run', mode: 'selftest' },
    {
      operation: 'shortvideo.run',
      mode: 'assemble',
      size: '64x64',
      shots: [{ imagePath: 'inputs/shot.png', duration: 0.3 }]
    },
    { operation: 'image.generate', mode: 'check' },
    { operation: 'image.generate', mode: 'text2img', prompt: '海边' },
    { operation: 'image.generate', mode: 'variations', imagePath: 'inputs/shot.png' },
    {
      operation: 'script.run',
      mode: 'prepare',
      topic: '课程介绍',
      targetSeconds: 30,
      keyPoints: '课程时间与报名方式'
    },
    {
      operation: 'script.run',
      mode: 'validate',
      scriptPath: 'outputs/script.md',
      targetSeconds: 30
    }
  ])('accepts the domain request $operation / $mode through the public facade', (request) => {
    expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
  })

  it.each(['apiKey', 'baseUrl', 'headers', 'envFile'])(
    'rejects caller provider override %s',
    (key) => {
      expect(
        easelContentWriteSchema.safeParse({
          operation: 'image.generate',
          mode: 'text2img',
          prompt: '海边',
          [key]: 'caller override'
        }).success
      ).toBe(false)
    }
  )

  it('rejects a shot naming both an image and a video', () => {
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'shortvideo.run',
        mode: 'assemble',
        size: '64x64',
        shots: [{ imagePath: 'inputs/a.png', videoPath: 'inputs/a.mp4' }]
      }).success
    ).toBe(false)
  })
})
