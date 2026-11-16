import { i18n, translate } from './i18n'

const COPY = {
  en: {
    title: 'Codex native execution policy',
    native: 'Use native default',
    readonly: 'Read-only (network disabled)',
    help: 'Fixed when this Agent is created; follows its native chats and terminal launches. Studio group tools keep their existing permissions. This does not change global settings.',
    configured: 'Configured at creation (not a runtime observation)'
  },
  zh: {
    title: 'Codex 原生执行权限',
    native: '沿用原生默认',
    readonly: '只读（禁止网络）',
    help: '创建时固定，随此 Agent 的原生会话和终端启动生效。Studio 群聊工具继续使用既有授权，不修改全局设置。',
    configured: '创建时设置（不是运行时观测）'
  }
} as const

export function nativePolicyCopy(key: keyof typeof COPY.en): string {
  return translate(
    `agentStudio.nativePolicy.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}
