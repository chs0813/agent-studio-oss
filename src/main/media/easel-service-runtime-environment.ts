import { createEaselAudioRuntimeEnvironment } from './easel-gateway-runtime-environment'
import { createEaselImageRuntimeEnvironment } from './easel-image-runtime-environment'
import { createEaselAiVideoRuntimeEnvironment } from './easel-ai-video-runtime-environment'
import { createEaselWechatRuntimeEnvironment } from './easel-wechat-runtime-environment'

export function createEaselServiceRuntimeEnvironment(
  input: Parameters<typeof createEaselImageRuntimeEnvironment>[0]
) {
  const image = createEaselImageRuntimeEnvironment(input)
  const video = createEaselAiVideoRuntimeEnvironment(input)
  const audio = createEaselAudioRuntimeEnvironment(input)
  const wechat = createEaselWechatRuntimeEnvironment(input)
  return async (request: unknown) => ({
    ...(await image(request)),
    ...(await video(request)),
    ...(await audio(request)),
    ...(await wechat(request))
  })
}
