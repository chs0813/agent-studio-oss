import { i18n, translate } from './i18n'

const COPY = {
  en: {
    directory: 'Directory',
    // The collection column's overlay hides the directory; its reopen control restores it by name.
    hideDirectory: 'Hide directory',
    graph: 'Organization graph',
    project: 'Filter by business project',
    all: 'All projects',
    unassigned: 'Unassigned',
    unavailableProject: 'Unavailable project',
    noRole: 'No role configured',
    unknownStatus: 'Status unverified',
    ambiguousStatus: 'Multiple runtime observations; status unverified',
    graphHelp:
      'Read-only project membership. Lines are not reporting relationships. Select an Agent to open the same profile.',
    noMembers: 'No Agents match this project and search.',
    count: 'Agents',
    close: 'Close profile',
    outside: 'This Agent is outside the current filter. Its unsaved profile stays open.',
    refresh: 'Refresh directory',
    loading: 'Loading project memberships…',
    unavailable: 'Project membership is unavailable. Refresh to retry.',
    graphLimited:
      'Graph display is limited to 200 memberships. Filter by project or use the directory to see all Agents.',
    search: 'Search name, system, project or role',
    profileUnknown: 'Profile unavailable'
  },
  zh: {
    directory: '通讯录',
    hideDirectory: '隐藏通讯录',
    graph: '组织图',
    project: '按业务项目筛选',
    all: '全部项目',
    unassigned: '未归属项目',
    unavailableProject: '项目不可用',
    noRole: '未配置岗位',
    unknownStatus: '状态未核实',
    ambiguousStatus: '存在多条运行观测，状态未核实',
    graphHelp: '只读展示项目归属，连线不是上下级关系。点击智能体打开同一份档案。',
    noMembers: '当前项目与搜索条件下没有智能体。',
    count: '位智能体',
    close: '关闭档案',
    outside: '此智能体不在当前筛选中，未保存的档案仍保持打开。',
    refresh: '刷新通讯录',
    loading: '正在加载项目归属…',
    unavailable: '项目归属读取失败，请刷新重试。',
    graphLimited: '组织图最多展示 200 项归属。请按项目筛选，或在通讯录查看全部智能体。',
    search: '搜索名字、系统、项目或岗位',
    profileUnknown: '档案暂不可用'
  }
} as const

export function organizationCopy(key: keyof typeof COPY.en): string {
  const locale = i18n.language === 'zh' ? 'zh' : 'en'
  return translate(`agentStudio.organization.${key}`, COPY[locale][key])
}
