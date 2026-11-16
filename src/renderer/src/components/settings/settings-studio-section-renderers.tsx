import type { ReactNode } from 'react'
import { translate } from '@/i18n/i18n'
import { StudioRuntimeParametersSection } from './StudioRuntimeParametersSection'
import { StudioAutonomySettings } from './StudioAutonomySettings'
import { StudioExternalAgentStatus } from './StudioExternalAgentStatus'
import { StudioWorkspaceSettings } from './StudioWorkspaceSettings'
import { RoomDefaultsSection } from './RoomDefaultsSection'
import { DirectMessageSettings } from './DirectMessageSettings'
import { ModelTierSettingsSection } from './ModelTierSettingsSection'
import { SettingsSection } from './SettingsSection'
import type { SettingsRenderContext } from './settings-render-context'

export function renderStudioSettingsSections({
  model,
  navigation,
  view
}: SettingsRenderContext): ReactNode {
  const props = { settings: model.settings, updateSettings: model.updateSettings }
  const sections = [
    {
      id: 'studio-runtime',
      title: translate('agentStudio.runtimeParameters.title', '运行参数'),
      content: <StudioRuntimeParametersSection {...props} />
    },
    {
      id: 'studio-autonomy',
      title: translate('agentStudio.settings.autonomy', '自治与审批'),
      content: <StudioAutonomySettings />
    },
    {
      id: 'studio-organization',
      title: translate('agentStudio.settings.organizationDefaults', '组织默认'),
      content: (
        <div className="space-y-5">
          <StudioWorkspaceSettings {...props} />
          <RoomDefaultsSection {...props} />
          <DirectMessageSettings {...props} />
        </div>
      )
    },
    {
      id: 'studio-models',
      title: translate('agentStudio.settings.models', '模型档位'),
      content: <ModelTierSettingsSection />
    },
    {
      id: 'studio-external-agents',
      title: translate('agentStudio.externalAgent.title', '外部 Agent'),
      content: <StudioExternalAgentStatus />
    }
  ]
  return sections.map(({ id, title, content }) => (
    <SettingsSection
      key={id}
      id={id}
      title={title}
      description=""
      searchEntries={navigation.getSectionSearchEntries(id)}
    >
      {view.isSectionMounted(id) ? content : null}
    </SettingsSection>
  ))
}
