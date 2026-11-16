import { z } from 'zod'

export const easelWechatAccountReadSchema = z
  .object({ operation: z.literal('accounts.wechat.check') })
  .strict()

export const easelWechatAccountResultSchema = z
  .object({
    kind: z.literal('wechat_connection'),
    platform: z.literal('wechat-oa'),
    configured: z.boolean(),
    status: z.enum(['not_configured', 'verified', 'failed', 'unverifiable']),
    message: z.string().max(500),
    checkedAt: z.string().datetime()
  })
  .strict()
