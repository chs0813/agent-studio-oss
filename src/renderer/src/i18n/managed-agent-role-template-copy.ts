import { i18n, translate } from './i18n'

const messages = {
  title: ['Instance role template', '实例岗位模板'],
  none: ['No template', '不使用模板'],
  preview: ['Preview templates and source', '预览模板与来源'],
  customization: ['Instance customization', '实例定制说明'],
  timing: [
    'The Agent carries its role template into private chat and Room on the next send. Each conversation keeps its own history. Existing sessions, repository rules and Agent permissions remain unchanged.',
    '岗位模板跟随 Agent，私聊和群聊从下一次发送应用同一份任务上下文；各会话历史保持独立。不重启已有会话，不覆盖仓库规则或改变 Agent 权限。'
  ],
  unsupported: [
    'This system or runtime has no template application support in this batch. Preview only.',
    '该系统或运行时本批未接入模板生效能力，仅可预览。'
  ],
  grokTiming: [
    'The Agent carries the same role template into private chat and Room on the next send. The session and model remain unchanged. Evidence is recorded only after native completion; the ACP turn id is local correlation, not provider-issued.',
    '岗位模板跟随 Agent，私聊和群聊从下一次发送应用同一份任务上下文；各会话历史保持独立。不重启会话或改变模型；原生回合完成后才记录，ACP 回合标识为本地关联标识，不冒充模型服务签发的标识。'
  ],
  claudeTiming: [
    'The Agent carries the same role template into private chat and Room through the existing Claude Gateway runtime. Evidence is recorded after native completion using the assistant message id. Existing sessions, model routing and permissions remain unchanged.',
    '岗位模板跟随 Agent，私聊和群聊共用同一份设置，通过既有 Claude Gateway 运行通道应用；原生回合完成后按实际助手消息标识记录。不重启会话，不改变模型路由或权限。'
  ],
  openclawTiming: [
    'The Agent carries the same role template into private chat and Room through the existing OpenClaw Gateway. Evidence is recorded after native completion using the local ACP turn id. Conversation histories, model routing and permissions remain unchanged.',
    '岗位模板跟随 Agent，私聊和群聊共用同一份设置，通过既有 OpenClaw Gateway 应用；原生回合完成后按本地 ACP 回合标识记录。各会话历史保持独立，不改变模型路由或权限。'
  ],
  nativeCompleted: [
    'Last context used by a completed native prompt, not business acceptance',
    '最近完成的原生回合所用上下文，不代表业务验收通过'
  ],
  hermesTiming: [
    'The Agent carries the same role template into private chat and Room through the existing Hermes profile. Evidence is recorded after native completion; Room uses its existing durable receipt. Profiles, sessions, model routing and permissions remain unchanged.',
    '岗位模板跟随 Agent，私聊和群聊通过既有 Hermes profile 共用同一份设置；原生回合完成后记录，群聊沿用持久回执。保持 profile、会话、模型路由及权限不变。'
  ],
  grokPending: [
    'No template context from a completed native prompt recorded yet',
    '尚未记录已完成原生回合的模板上下文'
  ],
  guidance: [
    'Templates describe responsibilities, not installed skills, memory or effective permissions. SOUL.md, AGENTS.md and CLAUDE.md are not interchangeable.',
    '模板只描述职责，不代表已安装技能、已有记忆或有效权限。SOUL.md、AGENTS.md、CLAUDE.md 并非等价文件。'
  ],
  source: ['Source', '来源'],
  version: ['Version', '版本'],
  license: ['License and attribution', '许可与署名'],
  adapted: ['Adaptation', '适配说明'],
  accepted: [
    'Last provider-accepted context, not task completion',
    '最近被 Provider 接受的上下文，不代表任务完成'
  ],
  pending: [
    'No provider-accepted template context recorded yet',
    '尚未记录模板上下文被 Provider 接受'
  ],
  selectionInvalid: [
    'Template version or hash is invalid; your input is retained.',
    '模板版本或哈希无效，输入已保留。'
  ],
  selectionUnsupported: [
    'This system does not support template application; your input is retained.',
    '该系统未接入模板应用，输入已保留。'
  ]
} as const
export function roleTemplateCopy(key: keyof typeof messages) {
  const [en, zh] = messages[key]
  return translate(`agentStudio.roleTemplate.${key}`, i18n.language === 'zh' ? zh : en)
}
