import { z } from 'zod'
import type { NativeSessionBinding } from './native-session-adapter-types'

export const StudioDirectMessageOriginSchema = z
  .object({
    kind: z.literal('agent_direct'),
    fromAgentId: z.string().min(1),
    fromName: z.string().min(1),
    dmId: z.string().min(1),
    direction: z.enum(['request', 'reply', 'notice'])
  })
  .strict()

export type StudioDirectMessageOrigin = z.infer<typeof StudioDirectMessageOriginSchema>
export const STUDIO_DM_REPLY_TIMEOUT = 'studio_dm_reply_timeout'
/**
 * Stored as `noticeItemId` when a private message closes for lack of a reply. The timeout stays
 * on the ledger; telling the sender used to start a whole Agent turn for information only, which
 * after the 2026-11-08 startup replay meant one turn per old message.
 */
export const STUDIO_DM_TIMEOUT_NOTICE_SKIPPED = 'notice-skipped:timeout'
// Why the second sentence: a private message lands in the middle of the recipient's own work in
// its main conversation; without it the recipient took the message as its new task.
export const STUDIO_DM_REQUEST_INSTRUCTION =
  '（直接回答即可，本轮的最终回答会自动送回给对方；不需要回复时回答"(无需回复)"。这条私信插在你手头工作的中间：本轮只处理它，之前的任务不变，之后接着做。）'
export const STUDIO_DM_REPLY_INSTRUCTION =
  '（这是对方的回复，你的回答不会自动再转回；需要继续时调用 studio_direct_message。读完后接着做之前的任务。）'
/** Instructions written into messages before the wording changed; their history still hides them. */
const LEGACY_DM_INSTRUCTIONS = {
  request: '（直接回答即可，本轮的最终回答会自动送回给对方；不需要回复时回答"(无需回复)"。）',
  reply: '（这是对方的回复，你的回答不会自动再转回；需要继续时调用 studio_direct_message。）'
} as const

/** Only a queue-owned origin authorizes hiding the model-facing envelope. */
export function studioDirectMessageVisibleText(
  text: string,
  origin?: StudioDirectMessageOrigin
): string {
  if (!origin || origin.direction === 'notice') {
    return text
  }
  const marker = origin.direction === 'reply' ? `｜回复 ${origin.dmId}】\n` : `｜${origin.dmId}】\n`
  const end = text.indexOf(marker)
  const reply = origin.direction === 'reply'
  const suffix = [
    reply ? STUDIO_DM_REPLY_INSTRUCTION : STUDIO_DM_REQUEST_INSTRUCTION,
    reply ? LEGACY_DM_INSTRUCTIONS.reply : LEGACY_DM_INSTRUCTIONS.request
  ]
    .map((instruction) => `\n${instruction}`)
    .find((candidate) => text.endsWith(candidate))
  return end !== -1 && suffix && text.startsWith('【私信')
    ? text.slice(end + marker.length, -suffix.length)
    : text
}
export type StudioDirectMessageStatus =
  | 'queued'
  | 'delivered'
  | 'replied'
  | 'no_reply'
  | 'failed'
  | 'unknown'
  | 'held_quota'

export type StudioDirectMessage = {
  dmId: string
  fromAgentId: string
  toAgentId: string
  fromName: string
  toName: string
  fromBinding: NativeSessionBinding | null
  toBinding: NativeSessionBinding | null
  callerBinding: NativeSessionBinding
  callerTurnId: string
  roomId: string | null
  text: string
  status: StudioDirectMessageStatus
  retry?: { count: number; dueAt: string | null }
  requestItemId: string | null
  replyItemId: string | null
  noticeItemId: string | null
  responseText: string | null
  approval: { roomId: string; attentionId: string } | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
}

export type StudioDirectMessageSummary = Pick<
  StudioDirectMessage,
  | 'dmId'
  | 'fromAgentId'
  | 'toAgentId'
  | 'fromName'
  | 'toName'
  | 'status'
  | 'fromBinding'
  | 'toBinding'
  | 'replyItemId'
  | 'errorCode'
  | 'createdAt'
  | 'updatedAt'
>
