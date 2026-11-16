import { Building2, Gauge, Network, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { SettingsNavSection } from '@/lib/settings-navigation-types'

const GENERAL = new Set([
  'general',
  'appearance',
  'input',
  'shortcuts',
  'notifications',
  'stats',
  'setup-guide'
])
const ACCOUNTS = new Set(['agents', 'accounts', 'orchestration'])
const CONNECTIONS = new Set(['integrations', 'tasks', 'plugins', 'share-skills', 'linear'])
const SECURITY = new Set(['privacy', 'developer-permissions'])
const ADVANCED = new Set(['advanced', 'dev', 'experimental'])

export function regroupStudioSettings(sections: SettingsNavSection[]): SettingsNavSection[] {
  const accountSearch =
    sections.find((section) => section.id === 'orca-account')?.searchEntries ?? []
  return sections
    .filter((section) => section.id !== 'orca-account')
    .map((section) => ({
      ...section,
      searchEntries:
        section.id === 'accounts'
          ? [...section.searchEntries, ...accountSearch]
          : section.searchEntries,
      title:
        section.id === 'orchestration'
          ? translate('agentStudio.settings.agentSkillAccess', 'Agent 技能接入')
          : section.id === 'accounts'
            ? translate('agentStudio.settings.accounts', '账号')
            : section.title,
      group: GENERAL.has(section.id)
        ? 'interface'
        : ACCOUNTS.has(section.id)
          ? 'agent-accounts'
          : CONNECTIONS.has(section.id)
            ? 'connections'
            : SECURITY.has(section.id)
              ? 'security'
              : ADVANCED.has(section.id)
                ? 'advanced'
                : 'venue'
    }))
    .concat(
      [
        {
          id: 'studio-runtime',
          title: translate('agentStudio.runtimeParameters.title', '运行参数'),
          icon: Gauge,
          group: 'company'
        },
        {
          id: 'studio-autonomy',
          title: translate('agentStudio.settings.autonomy', '自治与审批'),
          icon: ShieldCheck,
          group: 'company'
        },
        {
          id: 'studio-organization',
          title: translate('agentStudio.settings.organizationDefaults', '组织默认'),
          icon: Building2,
          group: 'company'
        },
        {
          id: 'studio-models',
          title: translate('agentStudio.settings.models', '模型档位'),
          icon: SlidersHorizontal,
          group: 'company'
        },
        {
          id: 'studio-external-agents',
          title: translate('agentStudio.externalAgent.title', '外部 Agent'),
          icon: Network,
          group: 'company'
        }
      ].map((section) => ({ ...section, description: '', searchEntries: [] }))
    )
}
