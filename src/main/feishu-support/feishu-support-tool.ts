import { z } from 'zod'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'

export const FeishuSendSchema = z
  .object({
    chatId: z
      .string()
      .regex(/^oc_[A-Za-z0-9]+$/)
      .describe('The Feishu chat_id from the 【飞书售后群】 or 【飞书私信】 message.'),
    text: z.string().trim().min(1).max(8000).describe('Markdown text the customer will read.'),
    replyToMessageId: z
      .string()
      .regex(/^om_[A-Za-z0-9]+$/)
      .optional()
      .describe('Quote this Feishu message_id when the text answers it.'),
    mentions: z
      .array(z.string().regex(/^ou_[A-Za-z0-9]+$/))
      .max(10)
      .optional()
      .describe(
        'open_ids to @ in a group, taken from the 发送人 line of earlier messages in this chat; only people who have messaged this chat.'
      )
  })
  .strict()

export const feishuSupportTools = [
  {
    name: STUDIO_TOOL_NAMES.feishuSend,
    description:
      'Send a message as your own Feishu bot into a Feishu support group or direct chat you have received a message from. Use it for progress updates or follow-ups after the turn that answered the customer; the final reply of a turn started by a Feishu message is sent automatically, so do not repeat it here. Customers outside the organization read it: no internal paths, secrets or internal discussion.',
    inputSchema: z.toJSONSchema(FeishuSendSchema)
  }
]

/** The session-side half of the Feishu support channel: who may send, and how. */
export type FeishuSupportSessionTools = {
  /** True when the Agent has an enabled bot, so the tool is worth advertising to it. */
  hasBot(agentId: string): boolean
  send(
    agentId: string,
    input: z.infer<typeof FeishuSendSchema>
  ): Promise<{ messageId: string; chatName: string | null }>
}

export async function executeFeishuSupportTool(
  owner: FeishuSupportSessionTools | undefined,
  agentId: string,
  tool: string,
  args: unknown
): Promise<{ success: boolean; text: string } | null> {
  if (tool !== STUDIO_TOOL_NAMES.feishuSend) {
    return null
  }
  if (!owner?.hasBot(agentId)) {
    return {
      success: false,
      text: 'feishu_support_bot_missing: this Agent has no Feishu bot'
    }
  }
  const sent = await owner.send(agentId, FeishuSendSchema.parse(args))
  return { success: true, text: JSON.stringify({ sent: true, ...sent }) }
}
