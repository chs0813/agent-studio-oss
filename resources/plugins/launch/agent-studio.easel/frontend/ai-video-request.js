import { easelAiVideoWriteSchema } from '../../../../../src/shared/media/easel-ai-video.ts'
import { element } from './panel-bridge.js'

export function aiVideoRequest() {
  const text = (id) => element(id).value.trim()
  const mode = text('av-mode')
  const identity = {
    ...(text('av-provider') ? { provider: text('av-provider') } : {}),
    ...(text('av-model') ? { model: text('av-model') } : {})
  }
  if (mode !== 'check' && identity.provider === 'minimax') {
    if (![6, 10].includes(Number(text('av-duration')))) {
      throw new Error(
        'MiniMax Hailuo 时长须为 6 或 10 秒 · MiniMax Hailuo requires 6 or 10 seconds'
      )
    }
    if (text('av-audio') === 'on') {
      throw new Error('MiniMax Hailuo 请使用后期配音 · Add audio during postproduction')
    }
    if (mode === 'text2video' && text('av-ratio') !== '16:9') {
      throw new Error(
        'MiniMax 文生视频使用 16:9；其他画幅请用参考图片 · Use image input for other ratios'
      )
    }
  }
  return easelAiVideoWriteSchema.parse({
    operation: 'aivideo.generate',
    mode,
    ...identity,
    ...(mode === 'check'
      ? {}
      : {
          prompt: text('av-prompt'),
          ...(mode === 'image2video' ? { imagePath: text('av-image-path') } : {}),
          ...(text('av-output') ? { outputPath: text('av-output') } : {}),
          parameters: {
            ratio: text('av-ratio'),
            duration: Number(text('av-duration')),
            audio: text('av-audio')
          }
        })
  })
}
