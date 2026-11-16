import { i18n, translate } from './i18n'

const COPY = {
  en: {
    tab: 'Model tiers',
    heading: 'Model tiers',
    intro:
      'Each system names its strong, standard and light model. Managers start strong and staff standard; a post or hire can ask for another tier. A tier only sets where sessions start: the model pickers still change any one session.',
    system: 'System',
    strong: 'Strong',
    standard: 'Standard',
    light: 'Light',
    unset: 'Not set',
    noChoices: 'Open a chat with an Agent of this system once to list its models.',
    notOffered: 'not offered by this system now',
    save: 'Save tiers',
    saving: 'Saving…',
    saved:
      'Configuration saved. Verified followers apply it on later turns; manual and legacy selections are retained.',
    failed: 'Could not save the tiers. Reload and try again.',
    agentTier: 'Model tier',
    agentTierNone: 'Follow post / system default',
    agentTierHint:
      'Applies on later turns where following defaults is verified. Manual and legacy selections are retained.',
    postTier: 'Suggested model tier',
    postTierDefault: 'Default (manager strong, others standard)'
  },
  zh: {
    tab: '模型档位',
    heading: '模型档位',
    intro:
      '每个系统指定自己的强、标准、轻量模型。经理默认用强档，员工默认用标准档；岗位或招聘可以另选档位。档位只决定会话起步用哪个模型，之后仍可在模型选择器里单独改。',
    system: '系统',
    strong: '强',
    standard: '标准',
    light: '轻量',
    unset: '未设置',
    noChoices: '先和这个系统的任一智能体聊一次，才能列出它的模型。',
    notOffered: '该系统当前不提供',
    save: '保存档位',
    saving: '保存中…',
    saved: '配置已保存。已确认跟随默认的会话在后续回合应用；保留手动选择和旧会话记录。',
    failed: '档位保存失败，请重新加载后再试。',
    agentTier: '模型档位',
    agentTierNone: '跟随岗位 / 系统默认',
    agentTierHint: '确认跟随默认的会话在后续回合应用；保留手动选择和旧会话记录。',
    postTier: '建议模型档位',
    postTierDefault: '默认（经理强档，其他标准档）'
  }
} as const

export function modelTierCopy(key: keyof typeof COPY.en): string {
  return translate(`agentStudio.modelTier.${key}`, COPY[i18n.language === 'zh' ? 'zh' : 'en'][key])
}
