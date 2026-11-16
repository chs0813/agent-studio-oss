import { i18n, translate } from './i18n'

const COPY = {
  en: {
    description: 'Open a workshop to use its tools in your project.',
    empty: 'No workshops installed',
    emptyDescription: 'Enable plugins and manage workshop plugins in Settings.',
    pluginSettings: 'Plugin settings',
    loading: 'Loading workshops…',
    loadError: 'Could not load workshops',
    retry: 'Retry',
    open: 'Open workshop',
    back: 'All workshops',
    pending: 'Approval required in Plugins settings',
    disabled: 'Disabled in Plugins settings',
    errored: 'Plugin could not start',
    invalid: 'Invalid plugin',
    unavailable: 'Workshop panel unavailable',
    roleAgent: 'Role Agent',
    selectRoleAgent: 'Select an Agent',
    createRoleAgent: 'Create role Agent',
    openRoleChat: 'Open role chat',
    runtimeAccounts: 'Accounts & authentication',
    runtimeAgents: 'Local Agent runtimes',
    modelTest: 'Prepare model connection test',
    modelTestPrompt:
      'For this connection test, reply only: Model connection works. Do not use tools, read files, change settings or switch models.',
    runtimeSettingsDescription:
      'Choose chat models in the role’s native chat. Accounts and runtimes use the execution host selected in Studio Settings; media and ASR use workshop Services.',
    roleAgentDescription:
      'Choose a project or independent Agent, or create one with a system and role template.',
    agentOpenError: 'Could not open the Agent',
    reviewTitle: 'Workshop review and rework',
    reviewDescription:
      'Configure review with the selected executor, a separate reviewer and coordinator. Starting requires the existing explicit coordination authorization.',
    reviewUnavailable: 'The n8n review interface is unavailable on this host.',
    reviewInputTooLong:
      'This input exceeds the existing review task limit. Shorten it to configure review; the complete single-Agent task remains available.',
    reviewOpenError: 'Could not open this saved review execution.'
  },
  zh: {
    description: '打开车间，在项目中使用它提供的工具。',
    empty: '尚未安装车间',
    emptyDescription: '在插件设置中启用插件，并管理内容车间。',
    pluginSettings: '插件设置',
    loading: '正在加载车间…',
    loadError: '无法加载车间',
    retry: '重试',
    open: '打开车间',
    back: '全部车间',
    pending: '请在插件设置中批准权限',
    disabled: '已在插件设置中禁用',
    errored: '插件未能启动',
    invalid: '插件无效',
    unavailable: '车间面板不可用',
    roleAgent: '岗位 Agent',
    selectRoleAgent: '选择 Agent',
    createRoleAgent: '创建岗位 Agent',
    openRoleChat: '打开岗位对话',
    runtimeAccounts: '账号与认证',
    runtimeAgents: '本地 Agent 执行器',
    modelTest: '准备模型连接自测',
    modelTestPrompt:
      '本次仅测试当前会话模型连接，请只回复：模型连接正常。不要调用工具、读取文件、修改配置或切换模型。',
    runtimeSettingsDescription:
      '对话模型在岗位原生会话中选择。账号与执行器使用 Studio 设置中选定的执行宿主；媒体与 ASR 使用车间服务配置。',
    roleAgentDescription: '选择当前项目或独立的 Agent，或创建时选择智能体系统和岗位模板。',
    agentOpenError: '无法打开 Agent',
    reviewTitle: '车间审核与返工',
    reviewDescription: '复用所选执行岗位，另选独立审核与协调岗位。启动仍需现有的明确协调授权。',
    reviewUnavailable: '当前宿主没有可用的 n8n 审核入口。',
    reviewInputTooLong: '材料超过现有审核任务限制。可缩短材料后配置审核；完整单岗位任务仍可使用。',
    reviewOpenError: '无法打开该审核任务的保存执行。'
  }
} as const

export function translateFactory(key: keyof (typeof COPY)['en']): string {
  return translate(`agentStudio.factory.${key}`, COPY[i18n.language === 'zh' ? 'zh' : 'en'][key])
}
