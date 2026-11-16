import { i18n, translate } from './i18n'

const COPY = {
  en: {
    tab: 'Roles',
    heading: 'Role library',
    intro:
      'Roles describe what an Agent is responsible for. Every system can use them; pick one when creating an Agent or filling a seat.',
    newRole: 'New role',
    editRole: 'Edit role',
    name: 'Name',
    content: 'Duties',
    contentPlaceholder: 'What this role is responsible for, how it works and what it reports.',
    versionHint:
      'Changing the duties saves a new version. Agents using this role keep their version and are offered the update.',
    save: 'Save',
    cancel: 'Cancel',
    usedBy: 'used by {{count}} Agent(s)',
    history: '{{count}} versions',
    copyAsCustom: 'Copy as custom role',
    copySuffix: '(copy)',
    select: 'Select a role to see its duties.',
    importButton: 'Import from WorkBuddy',
    importHeading: 'Import WorkBuddy experts',
    importIntro:
      'Each expert becomes a custom role any system can use. The role carries the expert’s summary and points the Agent to its full instructions, so it stays current. Importing again updates the role.',
    importSearch: 'Search experts or teams',
    importEmpty: 'No WorkBuddy experts found on this Mac.',
    importTeam: '{{count}} expert(s)',
    importConfirm: 'Import {{count}}',
    importFailed: 'Import stopped. Roles imported before the error are kept.'
  },
  zh: {
    tab: '角色库',
    heading: '角色库',
    intro: '角色描述 Agent 负责什么，所有系统通用；新建 Agent 或填补席位时选择。',
    newRole: '新建角色',
    editRole: '编辑角色',
    name: '名称',
    content: '职责',
    contentPlaceholder: '这个角色负责什么、怎么工作、向谁汇报什么。',
    versionHint: '修改职责会保存为新版本；正在使用的 Agent 保留原版本，并收到更新提醒。',
    save: '保存',
    cancel: '取消',
    usedBy: '{{count}} 个 Agent 在用',
    history: '共 {{count}} 个版本',
    copyAsCustom: '复制为自定义角色',
    copySuffix: '（副本）',
    select: '选择一个角色查看职责。',
    importButton: '从 WorkBuddy 导入',
    importHeading: '导入 WorkBuddy 专家',
    importIntro:
      '每个专家会成为一个自定义角色，所有系统都能用。角色里放专家的简介，并指向它的完整设定文件，所以会跟着 WorkBuddy 更新。再次导入会更新同名角色。',
    importSearch: '搜索专家或团队',
    importEmpty: '这台 Mac 上没有找到 WorkBuddy 专家。',
    importTeam: '{{count}} 位专家',
    importConfirm: '导入 {{count}} 个',
    importFailed: '导入中断；出错前已导入的角色会保留。'
  }
} as const

export function roleLibraryCopy(
  key: keyof typeof COPY.en,
  values: Record<string, string | number> = {}
): string {
  const text = translate(
    `agentStudio.roleLibrary.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
  return Object.entries(values).reduce(
    (result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)),
    text
  )
}
