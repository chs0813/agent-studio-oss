import { i18n, translate } from './i18n'

const COPY = {
  en: {
    heading: 'Routines',
    intro:
      'Work this department does on a schedule. Each run is a routine ticket to its manager in the department Room; the next run waits until it is accepted.',
    empty: 'No routines yet.',
    suggested: 'Add suggested routines',
    add: 'Add routine',
    name: 'Title',
    goal: 'What to do and report each time',
    when: 'When',
    daily: 'Every day',
    weekdays: 'Every weekday',
    time: 'Time',
    review: 'Review',
    auto: 'Automatic (accepted when reported)',
    manual: 'Manual (waits for you in Tickets)',
    enabled: 'On',
    remove: 'Remove',
    save: 'Save',
    cancel: 'Cancel',
    failed: 'Could not save the routines. Reload and try again.'
  },
  zh: {
    heading: '例行任务',
    intro:
      '本部门按计划做的事。每次运行会在部门群聊给经理开一张例行工单；上一张验收后才会开下一张。',
    empty: '还没有例行任务。',
    suggested: '添加建议的例行任务',
    add: '添加例行任务',
    name: '名称',
    goal: '每次要做什么、汇报什么',
    when: '时间',
    daily: '每天',
    weekdays: '每个工作日',
    time: '时刻',
    review: '验收',
    auto: '自动（经理汇报即验收）',
    manual: '人工（在工单里等你验收）',
    enabled: '启用',
    remove: '删除',
    save: '保存',
    cancel: '取消',
    failed: '例行任务保存失败，请重新加载后再试。'
  }
} as const

export function routineCopy(key: keyof typeof COPY.en): string {
  return translate(`agentStudio.routine.${key}`, COPY[i18n.language === 'zh' ? 'zh' : 'en'][key])
}
