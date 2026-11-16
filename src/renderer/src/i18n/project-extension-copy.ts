import { i18n, translate } from './i18n'

const PROJECT_EXTENSION_COPY = {
  en: {
    agentChats: 'Agent chats',
    rooms: 'Rooms',
    directory: 'Directory',
    organization: 'Organization',
    superFactory: 'Super factory',
    directorySearch: 'Search name or system',
    directoryEmpty: 'No matching Agents',
    directorySelect: 'Select an Agent to view its identity',
    directoryName: 'Agent name',
    directoryNameHelp:
      'Names must be unique across systems and projects in this directory. Renaming preserves conversations and permissions.',
    directorySystem: 'System',
    directoryWorkspace: 'Execution workspace',
    directoryWorkspaceEmpty: 'Not bound to a workspace path',
    directorySave: 'Save name',
    directorySaving: 'Saving…',
    directorySaved: 'Name saved',
    backToProject: 'Back to project',
    loadingAgents: 'Loading agents',
    noAgentsTitle: 'No bound agents',
    noAgentsDescription:
      'Bind an agent to this project, then continue its native conversation here.',
    projectRequiredTitle: 'Select a project workspace',
    projectRequiredDescription:
      'Choose an existing workspace from the sidebar, or add a project to get started.',
    addProject: 'Add project'
  },
  zh: {
    agentChats: '会话',
    rooms: '群聊',
    directory: '通讯录',
    organization: '组织架构',
    superFactory: '超级工厂',
    directorySearch: '搜索名称或系统',
    directoryEmpty: '没有匹配的智能体',
    directorySelect: '选择智能体查看身份档案',
    directoryName: '智能体名称',
    directoryNameHelp: '名称在整个通讯录中唯一，不区分系统和项目。改名不会改变会话身份或权限。',
    directorySystem: '归属系统',
    directoryWorkspace: '执行工作区',
    directoryWorkspaceEmpty: '未绑定工作区路径',
    directorySave: '保存名称',
    directorySaving: '保存中…',
    directorySaved: '名称已保存',
    backToProject: '返回项目',
    loadingAgents: '正在加载智能体',
    noAgentsTitle: '没有已绑定的智能体',
    noAgentsDescription: '先为此项目绑定智能体，再在这里继续其原生会话。',
    projectRequiredTitle: '请选择项目工作区',
    projectRequiredDescription: '请从侧边栏选择已有工作区，或先添加一个项目。',
    addProject: '添加项目'
  }
} as const

type ProjectExtensionCopyKey = keyof (typeof PROJECT_EXTENSION_COPY)['en']

// Why: the upstream JSON catalogs are generated as a single-line artifact; keep this small Studio-only copy explicit until it joins that catalog pipeline.
export function translateProjectExtension(key: ProjectExtensionCopyKey): string {
  const locale = i18n.language === 'zh' ? 'zh' : 'en'
  return translate(`agentStudio.projectExtensions.${key}`, PROJECT_EXTENSION_COPY[locale][key])
}
