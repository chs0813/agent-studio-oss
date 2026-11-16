import { i18n, translate } from './i18n'

const COPY = {
  en: {
    'phase.starting': 'Starting the workflow…',
    'phase.running': 'Running',
    'phase.awaitingReview': 'Waiting for your review',
    'phase.succeeded': 'Completed',
    'phase.failed': 'Stopped with an error',
    'phase.canceled': 'Canceled',
    'phase.unknown': 'Status cannot be confirmed right now',
    'hint.running':
      'The role Agent is working on the highlighted stage. This view refreshes itself.',
    'hint.awaitingReview': 'Check the stage results, then approve, request changes or reject.',
    'hint.succeeded': 'All stages finished. Saved outputs are listed below.',
    'hint.canceled': 'The workflow was canceled. Clear it to start a new run.',
    'hint.unknown': 'The native task cannot currently be verified.',
    'stage.pending': 'Not started',
    'stage.running': 'In progress',
    'stage.done': 'Done',
    'stage.failed': 'Failed',
    'review.pending': 'Review',
    'review.awaiting': 'Your review',
    'review.done': 'Reviewed',
    'failure.codex_session_archived':
      "The Agent's Codex conversation is archived and could not be restored. Restore it from the conversation list, then run again.",
    'failure.codex_session_active_writer':
      'The Codex app is using this conversation (session lock). Close the Codex app, then run again.',
    'failure.native_chat_queue_provider_unavailable':
      "The Agent's system is not reachable. Make sure it is running and signed in, then run again.",
    'failure.native_chat_queue_restart_unknown':
      'Studio restarted while this task was running, so its outcome is unknown. Check the Agent conversation, then run again.',
    'failure.native_chat_queue_dispatch_failed':
      'The task never reached the Agent. Open the role conversation to check it, then run again.',
    'failure.provider_rate_limited':
      'The model provider rate-limited this Agent (HTTP 429 / quota), not a network timeout. Reassign to an Agent that is not limited, or retry later.',
    'failure.provider_capacity_exhausted':
      'The model provider is at capacity due to high demand, not a generic 500. Reassign to another Agent or retry later; do not automatically replay work that may already have run.',
    'failure.default': 'The workflow stopped with an error. Open Execution controls for details.',
    'failure.stage': 'Stopped at: {{stage}}',
    'action.review': 'Open review',
    'action.restart': 'Clear and start over'
  },
  zh: {
    'phase.starting': '正在启动流程…',
    'phase.running': '执行中',
    'phase.awaitingReview': '等待你审核',
    'phase.succeeded': '已完成',
    'phase.failed': '执行出错，已停止',
    'phase.canceled': '已取消',
    'phase.unknown': '暂时无法确认状态',
    'hint.running': '岗位 Agent 正在处理高亮的阶段，本页会自动刷新。',
    'hint.awaitingReview': '查看本阶段结果后，选择通过、修改或打回。',
    'hint.succeeded': '所有阶段已完成，产物列在下方。',
    'hint.canceled': '流程已取消，清除后可重新执行。',
    'hint.unknown': '当前无法确认原生任务状态。',
    'stage.pending': '未开始',
    'stage.running': '进行中',
    'stage.done': '已完成',
    'stage.failed': '失败',
    'review.pending': '人工审核',
    'review.awaiting': '等你审核',
    'review.done': '已审核',
    'failure.codex_session_archived':
      '该 Agent 的 Codex 会话已归档且未能自动恢复。请在会话列表中还原后重新执行。',
    'failure.codex_session_active_writer':
      'Codex App 正在使用这个会话（会话锁）。请关闭 Codex App 后重新执行。',
    'failure.native_chat_queue_provider_unavailable':
      '该 Agent 所在系统目前连不上。请确认它已启动并登录后重新执行。',
    'failure.native_chat_queue_restart_unknown':
      '任务执行期间 Studio 重启，结果未知。请先查看岗位对话，再重新执行。',
    'failure.native_chat_queue_dispatch_failed':
      '任务没有送达 Agent。请打开岗位对话检查会话后重新执行。',
    'failure.provider_rate_limited':
      '执行方模型限流（429/额度），不是网络超时。请换未限流的执行员或稍后重派。',
    'failure.provider_capacity_exhausted':
      '执行方模型容量不足（高负载），不是普通 500。请换其他执行员或稍后重派；不要自动重放可能已执行的工作。',
    'failure.default': '流程执行出错并已停止，可在「执行控制」查看详情。',
    'failure.stage': '停在：{{stage}}',
    'action.review': '去审核',
    'action.restart': '清除并重新开始'
  }
} as const

export type WorkshopRunCopyKey = keyof (typeof COPY)['en']

export function workshopRunCopy(key: WorkshopRunCopyKey, values?: Record<string, string>): string {
  return translate(
    `agentStudio.workshopRun.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key],
    values
  )
}

function isWorkshopRunCopyKey(key: string): key is WorkshopRunCopyKey {
  return key in COPY.en
}

/** Plain explanation for a queue error code; unknown codes fall back to a generic message. */
export function workshopRunFailureCopy(errorCode: string | undefined): string {
  const key = `failure.${errorCode ?? ''}`
  return workshopRunCopy(isWorkshopRunCopyKey(key) ? key : 'failure.default')
}
