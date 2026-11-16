import { z } from 'zod'

const text = (max: number) => z.string().trim().min(1).max(max)

/**
 * What a discussion concludes, written by the Room's moderator. Any group that deliberates and
 * then hands work on uses this shape: a conclusion, what is still disputed, the work items and
 * the departments that should own them. Items name departments, never Agents; who does the
 * work is the department's own business.
 */
export const DecisionMemoSchema = z
  .object({
    conclusion: text(2000),
    disagreements: z.array(text(500)).max(20).default([]),
    items: z
      .array(
        z
          .object({
            title: text(200),
            department: text(80),
            goal: text(2000),
            acceptance: text(2000)
          })
          .strict()
      )
      .max(30)
      .default([]),
    departments: z
      .array(z.object({ name: text(80), purpose: text(500) }).strict())
      .max(20)
      .default([]),
    /** The moderator's call on who approves; without it the operator does. */
    approval: z
      .object({ needsOperator: z.boolean(), reason: text(500) })
      .strict()
      .default({ needsOperator: true, reason: '未说明' })
  })
  .strict()
export type DecisionMemo = z.infer<typeof DecisionMemoSchema>
export const DECISION_MEMO_DECLINED_PREFIX = 'room.memo.declined:'

const FENCE = 'studio-decision'
const BLOCK = new RegExp(`\`\`\`${FENCE}\\s*\\n([\\s\\S]*?)\\n\`\`\``)

/** The memo inside a moderator's reply, or null when the reply carries none or it is invalid. */
export function parseDecisionMemo(body: string | undefined): DecisionMemo | null {
  const match = body ? BLOCK.exec(body) : null
  if (!match?.[1]) {
    return null
  }
  try {
    const parsed = DecisionMemoSchema.safeParse(JSON.parse(match[1]))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The reply text with the machine-readable block removed, for display beside the memo card. */
export function decisionMemoProse(body: string): string {
  return body.replace(BLOCK, '').trim()
}

/**
 * What only the operator decides. Everything else the think tank may approve on its own; a memo
 * that came from a business proposal always goes to the operator, whatever the memo says.
 */
export const OPERATOR_DECISIONS = [
  '新业务、新方向或改变整体优先级',
  '花钱、签约或承诺对外交付',
  '对外发布内容，或以用户名义联系他人',
  '涉及账号、密钥、隐私数据',
  '删除数据或其他不可逆操作',
  '法律、合规或安全风险'
] as const

/** System event body recording an approval; the suffix is the memo's event id. */
export const DECISION_MEMO_APPROVED_PREFIX = 'room.memo.approved:'

/** The moderator's instruction once a discussion ends; existing departments are preferred. */
export function decisionMemoRequest(departments: readonly string[]): string {
  const known = departments.length
    ? `现有部门：${departments.join('、')}。工作项优先交给现有部门；确实没有合适的部门时，才在 departments 里提出新部门。`
    : '现在还没有任何部门。每个工作项需要的部门都写进 departments。'
  return [
    '讨论已结束，请你作为主持人整理决策纪要',
    '[先用几段话写清：逐项推荐、各方异议及理由、未表态成员、仍待上一级裁决的事项。不要替上一级裁决异议。',
    `然后附一个 \`\`\`${FENCE} 代码块，内容是 JSON：`,
    '{"conclusion": "一句话结论", "disagreements": ["分歧"], ',
    '"items": [{"title": "工作项", "department": "负责部门", "goal": "要达成什么", "acceptance": "怎样算完成"}], ',
    '"departments": [{"name": "需要新建的部门", "purpose": "它负责什么"}], ',
    '"approval": {"needsOperator": true 或 false, "reason": "为什么"}}。',
    `${known}`,
    `下列事项必须由用户批准（needsOperator: true）：${OPERATOR_DECISIONS.join('；')}。`,
    '本次纪要提交给系统按汇报关系指定的上一级；没有明确上一级或总管所在群提交用户。上述必须用户批准的事项 needsOperator 设为 true，其他事项可设为 false，但仍须指定上一级明确批准，不自行批准。',
    '工作项写部门，不写具体成员。批准前不要开始执行]'
  ].join('\n')
}
