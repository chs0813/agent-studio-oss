import type { NativeChatMessage } from '../../../../shared/native-chat-types'

/**
 * When a long conversation should hand over to a fresh session of the same Agent. Each auto
 * compaction re-reads a large summary and reloads every tool and skill list, and a compacted
 * conversation grows back to the limit within minutes, so after a couple of compactions a fresh
 * session with a short handover costs far less per call. Systems that report no compaction events
 * use their context occupancy instead.
 */
export const RENEW_ADVICE_COMPACTIONS = 2
export const RENEW_ADVICE_OCCUPANCY = 80

export const HANDOFF_MARKER = '【交接】'

export function renewAdviceDue(input: { compactions: number; occupancy: number | null }): boolean {
  return (
    input.compactions >= RENEW_ADVICE_COMPACTIONS ||
    (input.occupancy !== null && input.occupancy >= RENEW_ADVICE_OCCUPANCY)
  )
}

export function handoffPrompt(): string {
  return [
    `${HANDOFF_MARKER}本会话即将换成同一 Agent 的新会话。请只用一条回复写交接，不要调用工具、不要继续做任务：`,
    '1. 当前任务目标与用户的关键要求、约束（原话要点）',
    '2. 已完成（含提交号/文件路径/验证结果）',
    '3. 进行中与下一步（具体到文件和命令）',
    '4. 未决问题与需避免的坑',
    '控制在 800 字内；能在记忆/待办里查到的写出处即可。'
  ].join('\n')
}

function text(message: NativeChatMessage): string {
  return message.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n')
    .trim()
}

/**
 * A queued notice (a direct-message status, for example) can be sent in the same turn ahead of
 * the request, so the marker counts at the start of any line. Why: the 永安项目经理 wrote its
 * handover but the renew button never appeared (user report, 2026-11-21).
 */
function requestsHandoff(value: string): boolean {
  return value.split('\n').some((line) => line.trimStart().startsWith(HANDOFF_MARKER))
}

/** The Agent's reply to the latest handover request, once a reply exists after it. */
export function findHandoffReply(messages: readonly NativeChatMessage[]): string | null {
  let requested = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user' && requestsHandoff(text(message))) {
      requested = index
      break
    }
  }
  if (requested < 0) {
    return null
  }
  const reply = messages
    .slice(requested + 1)
    .filter((message) => message.role === 'assistant')
    .map(text)
    .filter(Boolean)
    .join('\n\n')
  return reply || null
}

export function continuationDraft(handoff: string): string {
  return `续接上一会话（同一 Agent）。以下是上一会话的交接，先核对记忆与待办，再继续推进：\n\n${handoff}`
}

/** Drafts waiting for the renewed session's composer, by chat tab. */
const pendingContinuations = new Map<string, string>()

export function holdContinuation(tabId: string, draft: string): void {
  pendingContinuations.set(tabId, draft)
}

export function takeContinuation(tabId: string): string | null {
  const draft = pendingContinuations.get(tabId) ?? null
  pendingContinuations.delete(tabId)
  return draft
}

export function restoreContinuation(tabId: string, draft: string): void {
  if (!pendingContinuations.has(tabId)) {
    pendingContinuations.set(tabId, draft)
  }
}
