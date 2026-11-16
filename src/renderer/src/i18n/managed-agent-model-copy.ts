import { i18n, translate } from './i18n'

const COPY = {
  en: {
    tab: 'Models',
    post: 'Post tier',
    unset: 'System default',
    unmapped: 'No model configured for this system',
    personal: 'Personal override',
    postSource: 'Post',
    system: 'System default',
    conflict: 'Conflicting post tiers',
    configuration: 'Default configuration',
    source: 'Source',
    native: 'Native record',
    actual: 'Last execution',
    unknown: 'Unknown',
    manual: 'Session manual selection',
    following: 'Following defaults',
    private: 'Private chat',
    room: 'Room',
    noEvidence: 'No verified execution',
    preview: 'Unify by post (preview first)',
    confirm: 'Clear these personal overrides',
    cancel: 'Cancel',
    previewHint:
      'Only these personal overrides will be cleared. Session manual selections and legacy native records are retained. Changes apply on later turns where following defaults is verified.',
    previewChanged: 'The source changed. Review a new preview before confirming.',
    none: 'No personal overrides to clear.',
    saved: 'Configuration saved; execution is not yet confirmed.',
    failed: 'Save failed. Reload before trying again.',
    partial: 'Personal overrides cleared:',
    hint: 'Priority: session manual selection → personal override → post tier → system default. Missing session provenance retains the native record. Configuration does not prove execution.',
    mismatch: 'Differs from configuration (native aliases may differ).',
    save: 'Save post tier',
    refresh: 'Refresh native records'
  },
  zh: {
    tab: '模型',
    post: '岗位档位',
    unset: '系统默认',
    unmapped: '此系统尚未配置该档位模型',
    personal: '个人覆盖',
    postSource: '岗位',
    system: '系统默认',
    conflict: '岗位档位冲突',
    configuration: '默认配置',
    source: '来源',
    native: '原生记录',
    actual: '最近实际',
    unknown: '未知',
    manual: '会话手动选择',
    following: '跟随默认',
    private: '私聊',
    room: '群聊',
    noEvidence: '暂无已确证执行',
    preview: '按岗位统一（先预览）',
    confirm: '清除这些个人覆盖',
    cancel: '取消',
    previewHint:
      '仅清除下列个人覆盖；保留会话手动选择及旧原生记录。能确认跟随默认的会话在后续回合应用。',
    previewChanged: '配置源已更新，请重新预览后再确认。',
    none: '没有需要清除的个人覆盖。',
    saved: '配置已保存；尚未确认实际执行。',
    failed: '保存失败，请重新加载后再试。',
    partial: '已清除个人覆盖：',
    hint: '优先级：会话手动选择 → 个人覆盖 → 岗位档位 → 系统默认。会话来源不可确认时保留原生记录。配置写入不等于实际执行。',
    mismatch: '与配置不同（原生别名也可能不同）。',
    save: '保存岗位档位',
    refresh: '刷新原生记录'
  }
} as const

export function agentModelCopy(key: keyof typeof COPY.en): string {
  return translate(
    `agentStudio.modelPolicy.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}
