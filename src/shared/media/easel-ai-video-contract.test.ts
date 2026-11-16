import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

describe('original AI video public contract', () => {
  it.each([
    { operation: 'aivideo.generate', mode: 'check', provider: 'agnes' },
    {
      operation: 'aivideo.generate',
      mode: 'text2video',
      provider: 'agnes',
      prompt: '海边日落，缓慢推进，无对白',
      parameters: { ratio: '16:9', duration: 5 }
    },
    {
      operation: 'aivideo.generate',
      mode: 'image2video',
      provider: 'agnes',
      prompt: '杯子旁阳光缓慢移动',
      imagePath: 'inputs/cup.png',
      parameters: { ratio: '9:16', duration: 5, audio: 'auto' }
    }
  ])('accepts $mode through the existing facade', (request) => {
    expect(easelContentWriteSchema.safeParse(request).success).toBe(true)
  })

  it.each(['apiKey', 'baseUrl', 'pollUrl', 'command'])('rejects caller %s overrides', (field) => {
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'aivideo.generate',
        mode: 'text2video',
        prompt: '海边',
        parameters: { ratio: '16:9', duration: 5 },
        [field]: 'override'
      }).success
    ).toBe(false)
  })

  it.each([
    { mode: 'image2video', prompt: '海边', parameters: { ratio: '16:9', duration: 5 } },
    { mode: 'text2video', prompt: ' ', parameters: { ratio: '16:9', duration: 5 } },
    { mode: 'text2video', prompt: '海边', parameters: { duration: 5 } },
    { mode: 'text2video', prompt: '海边', parameters: { ratio: '16:9', duration: 2 } },
    {
      mode: 'text2video',
      prompt: '海边',
      parameters: { ratio: '16:9', duration: 5, token: 'override' }
    }
  ])('rejects incomplete or unsupported input', (request) => {
    expect(
      easelContentWriteSchema.safeParse({ operation: 'aivideo.generate', ...request }).success
    ).toBe(false)
  })

  it('keeps the original submit, poll and download inside the host and panel deadline', () => {
    expect(easelProductionTimeoutMs({ operation: 'aivideo.generate', mode: 'check' })).toBe(30_000)
    expect(easelProductionTimeoutMs({ operation: 'aivideo.generate', mode: 'text2video' })).toBe(
      1_420_000
    )
    expect(
      easelProductionTimeoutMs({
        operation: 'aivideo.generate',
        mode: 'image2video',
        parameters: { timeout: 120, pollInterval: 2 }
      })
    ).toBe(632_000)
  })
})
