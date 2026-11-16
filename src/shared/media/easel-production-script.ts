import { z } from 'zod'

const text = z.string().regex(/\S/)
const seconds = z.number().int().min(7).max(1800)
export const easelScriptWriteSchema = z.discriminatedUnion('mode', [
  z
    .object({
      operation: z.literal('script.run'),
      mode: z.literal('prepare'),
      topic: text.max(160).optional(),
      targetSeconds: seconds,
      platform: z.enum(['抖音', '视频号', '小红书', 'B站', 'YouTube']).optional(),
      contentType: text.max(40).optional(),
      tone: z.enum(['专业', '轻松', '犀利', '对话感']).optional(),
      keyPoints: text.max(2000),
      profile: text.max(160).optional()
    })
    .strict(),
  z
    .object({
      operation: z.literal('script.run'),
      mode: z.literal('validate'),
      scriptPath: text.max(4096),
      narrationPath: text.max(4096).optional(),
      targetSeconds: seconds
    })
    .strict()
])
