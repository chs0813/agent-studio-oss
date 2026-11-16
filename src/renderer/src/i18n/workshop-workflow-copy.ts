import { i18n, translate } from './i18n'

const COPY = {
  en: {
    title: 'Prepared workshop task',
    review: 'Review task',
    run: 'Run through n8n',
    draft: 'Prepare role draft',
    select: 'Select a role Agent to execute this task.',
    unavailable: 'Connect n8n in Settings to run this task as a workflow.',
    refresh: 'Refresh execution',
    pending: 'Execution is not yet confirmed. Refresh to recover the original run.',
    unknown: 'The native task cannot currently be verified.',
    error: 'Unable to verify the workflow. Its saved execution reference has been retained.',
    admission:
      'The selected Agent or execution bridge is not ready. Check its configuration in Settings.',
    draftError:
      'Could not prepare the selected role draft. Check its conversation and existing draft.',
    finished: 'Clear completed execution reference',
    outputs: 'Saved workflow outputs',
    emptyOutputs: 'No saved artifact receipt was returned.',
    status: 'Execution status',
    restored: 'Saved workshop execution',
    singleStage: 'Run the task'
  },
  zh: {
    title: '已准备的车间任务',
    review: '查看任务内容',
    run: '通过 n8n 执行',
    draft: '准备岗位草稿',
    select: '请选择执行此任务的岗位 Agent。',
    unavailable: '请在设置中连接 n8n，再通过工作流执行此任务。',
    refresh: '刷新执行',
    pending: '尚未确认执行，请刷新以恢复原执行。',
    unknown: '当前无法确认原生任务状态。',
    error: '无法确认工作流，已保留原执行引用供恢复。',
    admission: '所选 Agent 或执行桥尚未就绪，请在设置中检查配置。',
    draftError: '无法准备所选岗位的草稿，请检查岗位会话及已有草稿。',
    finished: '清除已完成执行的显示引用',
    outputs: '工作流保存的产物',
    emptyOutputs: '尚未返回保存的产物回执。',
    status: '执行状态',
    restored: '已保存的车间执行',
    singleStage: '执行任务'
  }
} as const

export function workshopWorkflowCopy(key: keyof (typeof COPY)['en']): string {
  return translate(
    `agentStudio.workshopWorkflow.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}
