import type { RoomV2Event } from './room-v2-types'
import { z } from 'zod'
import { isRoomPassReply } from './room-v2-mention-text'

const text = (max: number) => z.string().trim().min(1).max(max)
const issueId = z.string().regex(/^[1-9]\d{0,2}$/)
const issue = z
  .object({
    id: issueId,
    question: text(500),
    options: z.array(text(500)).min(1).max(8),
    recommendation: text(500)
  })
  .strict()
  .refine((value) => value.options.includes(value.recommendation))
const agenda = z
  .object({ issues: z.array(issue).min(1).max(20) })
  .strict()
  .refine(({ issues }) => new Set(issues.map((item) => item.id)).size === issues.length)
const review = z
  .object({
    decisions: z
      .array(
        z
          .object({
            issueId,
            continue: z.boolean(),
            reason: text(1000)
          })
          .strict()
      )
      .max(20)
  })
  .strict()
export type DiscussionIssue = z.infer<typeof issue> & { supplemental?: true }
export type DiscussionPosition = {
  agentId: string
  issueId: string
  position: 'agree' | 'object' | 'continue' | 'missing'
  reason: string
  supplemental?: true
}

function block(body: string | undefined, fence: string): unknown {
  const match = body?.match(new RegExp(`\`\`\`${fence}\\s*\\n([\\s\\S]*?)\\n\`\`\``))
  try {
    return match?.[1] ? JSON.parse(match[1]) : null
  } catch {
    return null
  }
}
export function parseDiscussionAgenda(body: string | undefined): DiscussionIssue[] | null {
  const result = agenda.safeParse(block(body, 'studio-agenda'))
  return result.success ? result.data.issues : null
}
export function parseDiscussionReview(body: string | undefined, requested: readonly string[]) {
  const result = review.safeParse(block(body, 'studio-discussion-review'))
  if (!result.success) {
    return null
  }
  const decisions = result.data.decisions
  return decisions.length === requested.length &&
    new Set(decisions.map((item) => item.issueId)).size === requested.length &&
    decisions.every((item) => requested.includes(item.issueId))
    ? decisions
    : null
}

/** Only explicit tags request more discussion; an omitted stance agrees by policy but stays visible. */
export function discussionPositions(
  issues: readonly DiscussionIssue[],
  replies: readonly { agentId: string; body?: string }[]
): DiscussionPosition[] {
  return replies.flatMap(({ agentId, body }) => {
    const tags = [
      ...(body ?? '').matchAll(
        /【事项\s*([1-9]\d{0,2})\s*[：:]\s*(需继续讨论|异议|同意)\s*】([^【]*)/g
      )
    ]
    return issues.map(({ id, supplemental }) => {
      const matches = tags.filter((match) => match[1] === id)
      const selected =
        matches.find((match) => match[2] === '需继续讨论') ??
        matches.find((match) => match[2] === '异议') ??
        matches[0]
      const position: DiscussionPosition['position'] =
        selected?.[2] === '需继续讨论'
          ? 'continue'
          : selected?.[2] === '异议'
            ? 'object'
            : selected || (!supplemental && isRoomPassReply(body))
              ? 'agree'
              : 'missing'
      return {
        agentId,
        issueId: id,
        position,
        ...(supplemental ? { supplemental } : {}),
        reason: selected?.[3]?.trim().slice(0, 1000) ?? ''
      }
    })
  })
}

export function discussionAgendaRequest(): string {
  return [
    '请作为主持人整理第 1 轮独立建议，列出待决事项、候选方案和推荐方案，不替上一级裁决。',
    '附一个 ```studio-agenda JSON 代码块：',
    '{"issues":[{"id":"1","question":"问题","options":["方案 A","方案 B"],"recommendation":"方案 A"}]}',
    '编号使用不重复的正整数；推荐方案必须与某个候选方案完全相同。最多 20 项。'
  ].join('\n')
}

export function renderDiscussionIssues(issues: readonly DiscussionIssue[]): string {
  return issues
    .map(
      (item) =>
        `事项${item.id}：${item.question}\n候选：${item.options.join('；')}\n${item.supplemental ? '成员补充事项，尚无主持人推荐' : `主持人推荐：${item.recommendation}`}`
    )
    .join('\n\n')
}

export function renderDiscussionPositions(positions: readonly DiscussionPosition[]): string {
  const labels = {
    agree: '同意推荐',
    object: '异议',
    continue: '需继续讨论',
    missing: '未表态（按规则同意推荐）'
  }
  return positions
    .map(
      (item) =>
        `${item.agentId} · 事项${item.issueId}：${item.supplemental && item.position === 'missing' ? '未表态（新增事项待上一级决定）' : labels[item.position]}${item.reason ? `；${item.reason}` : ''}`
    )
    .join('\n')
}

export const DiscussionExtensionRequestSchema = z
  .object({
    startId: z.string().min(1).max(200),
    issueIds: z
      .array(issueId)
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length),
    rounds: z.number().int().min(1).max(20)
  })
  .strict()
export const DiscussionExtensionRecordSchema = DiscussionExtensionRequestSchema.extend({
  baseRound: z.number().int().min(3).max(200),
  reviewerAgentId: z.string().min(1).max(200).nullable(),
  expiresAt: z.iso.datetime({ offset: true })
})
/** A moderator's discussion verdict as recorded on its Room event. */
export const DiscussionDecisionRecordSchema = z
  .object({
    startId: z.string().trim().min(1).max(200),
    reviewerAgentId: z.string().trim().min(1).max(200).nullable(),
    round: z.number().int().min(1),
    extensionApprovalId: z.string().trim().min(1).max(200).optional()
  })
  .strict()
export type DiscussionExtensionRequest = z.infer<typeof DiscussionExtensionRequestSchema>
export type DiscussionExtensionRecord = z.infer<typeof DiscussionExtensionRecordSchema>

export function supersedesDiscussionSummary(request: RoomV2Event, later: RoomV2Event): boolean {
  const decision = request.discussionDecision
  return (
    !!decision &&
    later.sequence > request.sequence &&
    ((later.sourceRef?.id === decision.startId &&
      ['discussion_round', 'discussion_summary'].includes(later.sourceRef.kind)) ||
      (!decision.extensionApprovalId &&
        later.discussionExtension?.startId === decision.startId &&
        later.discussionExtension.baseRound === decision.round))
  )
}

export function withDiscussionSupplements(
  issues: readonly DiscussionIssue[],
  replies: readonly { body?: string }[]
): DiscussionIssue[] {
  const result = [...issues]
  for (const reply of replies) {
    for (const match of (reply.body ?? '').matchAll(
      /【事项\s*([1-9]\d{0,2})\s*[：:]\s*(需继续讨论|异议|同意)\s*】([^【]*)/g
    )) {
      if (result.some((item) => item.id === match[1])) {
        continue
      }
      result.push({
        id: match[1],
        question: match[3]?.trim().slice(0, 500) || '成员补充事项',
        options: ['提交上一级决定'],
        recommendation: '提交上一级决定',
        supplemental: true
      })
    }
  }
  return result
}
