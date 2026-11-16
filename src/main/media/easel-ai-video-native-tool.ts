import { z } from 'zod'
import { easelAiVideoInputSchema } from '../../shared/media/easel-ai-video'

export const easelAiVideoTool = {
  name: 'easel_ai_video',
  description:
    'Generate an AI video through original provider submit/poll/download and the execution host media binding. check is offline configuration only; declared audio does not prove music or faithful dialogue. text2video requires a prompt and explicit aspect ratio; image2video also requires a workspace image. Actual MP4 bytes and source-preserving artifacts are verified and retained under outputs. Credentials/endpoints belong to the execution host and cannot be supplied in tool arguments. Provider rejection is a failure, never a synthetic success; do not replay an uncertain external job automatically.',
  inputSchema: z.toJSONSchema(easelAiVideoInputSchema, { io: 'input' })
}

export function parseEaselAiVideoRequest(argumentsValue: unknown) {
  return {
    ...easelAiVideoInputSchema.parse(argumentsValue),
    operation: 'aivideo.generate' as const
  }
}
