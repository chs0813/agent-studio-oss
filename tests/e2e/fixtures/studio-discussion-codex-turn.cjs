// Deterministic discussion protocol responses; no model or provider connection.
module.exports = ({ thread, turn, text, send, pendingTools, complete }) => {
  thread.discussionScenario ||= text.match(/STUDIO_DISCUSSION_(ORDINARY|CONTINUE|EXTEND)/)?.[1]
  if (!thread.discussionScenario) {
    return false
  }
  const scenario = thread.discussionScenario
  let response = `STUDIO_DISCUSSION_${scenario} 原始建议：路径 A，时间明天。`
  if (text.includes('整理第 1 轮独立建议')) {
    response = `\`\`\`studio-agenda\n${JSON.stringify({
      issues: [
        { id: '1', question: '实施路径', options: ['A', 'B'], recommendation: 'A' },
        { id: '2', question: '上线时间', options: ['今天', '明天'], recommendation: '明天' }
      ]
    })}\n\`\`\``
  } else if (text.includes('以下事项有成员要求继续讨论')) {
    response =
      '```studio-discussion-review\n{"decisions":[{"issueId":"2","continue":true,"reason":"依赖尚需确认"}]}\n```'
  } else if (text.includes('讨论已结束，请你作为主持人整理决策纪要')) {
    if (scenario === 'EXTEND' && !thread.discussionExtensionRequested) {
      const startId = text.match(/startId: "([^"]+)"/)?.[1]
      if (!startId) {
        throw new Error('discussion_fixture_missing_start')
      }
      thread.discussionExtensionRequested = true
      turn.items[1].text = '加轮申请已提交，等待批准。'
      const callId = `discussion-approval-${turn.id}`
      pendingTools.set(callId, complete)
      setTimeout(
        () =>
          send({
            id: callId,
            method: 'item/tool/call',
            params: {
              threadId: thread.id,
              turnId: turn.id,
              callId,
              namespace: null,
              tool: 'studio_request_approval',
              arguments: {
                category: 'discussion',
                title: '请求继续确认事项 2',
                detail: '依赖方尚未确认，需要再讨论一轮',
                discussion: { startId, issueIds: ['2'], rounds: 1 }
              }
            }
          }),
        25
      )
      return true
    }
    response = `报告：推荐 A，普通异议保留，交上一级决定。\n\`\`\`studio-decision\n${JSON.stringify(
      {
        conclusion: '推荐 A，明天上线；交上一级决定',
        disagreements: scenario === 'ORDINARY' ? ['成员认为 B 更合适'] : [],
        items: [],
        departments: [],
        approval: { needsOperator: true, reason: '本测试群提交用户验收' }
      }
    )}\n\`\`\``
  } else if (text.includes('请逐项表态')) {
    response =
      scenario === 'ORDINARY'
        ? '【事项1：异议】B 更合适\n【事项2：同意】'
        : '【事项1：同意】\n【事项2：需继续讨论】依赖未确认'
  } else if (text.includes('仅讨论下列仍需讨论') || text.includes('仅讨论本次获批')) {
    response =
      scenario === 'EXTEND' &&
      !thread.discussionExtensionRequested &&
      !text.includes('仅讨论本次获批')
        ? '事项2：依赖仍未确认，建议申请加轮'
        : '事项2：依赖已经确认，建议明天上线'
  }
  turn.items[1].text = response
  setTimeout(complete, 25)
  return true
}
