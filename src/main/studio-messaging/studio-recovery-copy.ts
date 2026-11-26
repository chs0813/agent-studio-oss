/**
 * Plain wording for recovery cards. Why: the person reads these, and raw IDs ("原成员：
 * managed-agent-…；原处理项：studio-approval-…") told them nothing about whose turn or which
 * message was at stake. IDs stay in the event's structured fields for the owners that need them.
 */
export function recoveryMessageExcerpt(source: unknown): string | null {
  if (typeof source !== 'object' || source === null || !('text' in source)) {
    return null
  }
  const text = typeof source.text === 'string' ? source.text.replace(/\s+/g, ' ').trim() : ''
  if (!text) {
    return null
  }
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

export function recoveryRequestBody(input: {
  approver: string
  member: string
  excerpt: string | null
}): string {
  return [
    `【待 ${input.approver} 批准 · 恢复处理】放弃无法核实的一轮：${input.member}`,
    ...(input.excerpt ? [`原消息：「${input.excerpt}」`] : []),
    `这一轮已无法确认是否做完（常见原因：应用重启或连接中断）。批准：放弃这一轮，不会重发原消息；若它其实仍在运行，会等它结束。拒绝：留给 ${input.member} 继续核实，或上交给别人处理。`
  ].join('\n')
}

export function recoveryDecider(
  actor: { kind: string; id: string },
  describeAgent: (agentId: string) => string | null
): string {
  return actor.kind === 'agent' ? (describeAgent(actor.id) ?? actor.id) : '用户'
}
