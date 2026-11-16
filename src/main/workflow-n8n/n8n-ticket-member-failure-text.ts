/** Leads decide retry vs. reassignment from the cause; never ask them to dig raw records. */
const FAILURE_HINTS: Record<string, string> = {
  provider_rate_limited: '执行方模型限流（429/额度），不是网络超时；换未限流的执行员或稍后重派',
  provider_capacity_exhausted:
    '执行方模型容量不足（高负载），不是普通 500；换其他执行员或稍后重派，不要自动重放可能已执行的工作',
  quota_exhausted: '执行方额度用尽；换执行员或等额度恢复后重派',
  native_task_not_started: '任务启动前中断（未发给执行员），可直接重派',
  native_output_unverifiable:
    '执行员已答复，但结果文件不在任务工作区内或无法核对；检查交付路径后重派',
  workflow_declared_artifact_unavailable:
    '声明的产物不在任务工作区内；让执行员把产物写进任务工作区',
  native_chat_queue_provider_unavailable: '执行方服务未就绪，未发送；可直接重派'
}

export function ticketMemberFailureText(reason: string | undefined): string {
  if (!reason) {
    return '原执行失败，原因未记录；请用 studio_get_review_task 查看。'
  }
  return `原执行失败。原因：${reason}${FAILURE_HINTS[reason] ? `（${FAILURE_HINTS[reason]}）` : ''}。`
}
