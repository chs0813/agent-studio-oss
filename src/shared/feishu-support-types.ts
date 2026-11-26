import { z } from 'zod'

/** One Feishu self-built app bot, bound to the one Studio Agent (a project manager) it speaks for. */
export const FeishuSupportBotSchema = z
  .object({
    agentId: z.string().min(1),
    appId: z.string().regex(/^cli_[A-Za-z0-9]+$/),
    appSecret: z.string().min(1),
    enabled: z.boolean()
  })
  .strict()
export type FeishuSupportBot = z.infer<typeof FeishuSupportBotSchema>

export const FeishuSupportConfigSchema = z
  .object({ bots: z.array(FeishuSupportBotSchema) })
  .strict()
export type FeishuSupportConfig = z.infer<typeof FeishuSupportConfigSchema>

export type FeishuSupportConnection =
  | 'disabled'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'

/** What the renderer sees: never the app secret. */
export type FeishuSupportBotStatus = {
  agentId: string
  agentName: string | null
  appId: string
  enabled: boolean
  connection: FeishuSupportConnection
  botName: string | null
  error: string | null
}

export type FeishuSupportStatus = {
  available: boolean
  bots: FeishuSupportBotStatus[]
  agents: { id: string; name: string }[]
}

export type FeishuSupportSaveInput = {
  agentId: string
  appId: string
  /** Empty keeps the stored secret of an existing bot. */
  appSecret: string
  enabled: boolean
}

export type FeishuSupportApi = {
  status: () => Promise<FeishuSupportStatus>
  save: (input: FeishuSupportSaveInput) => Promise<FeishuSupportStatus>
  remove: (appId: string) => Promise<FeishuSupportStatus>
  onChanged: (listener: (status: FeishuSupportStatus) => void) => () => void
}
