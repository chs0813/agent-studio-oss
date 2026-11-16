import type { GlobalSettings } from '../../../../shared/global-settings-types'
import { DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED } from '../../../../shared/claude-ai-connectors'
import { translate } from '@/i18n/i18n'
import { SettingsSwitchRow } from './SettingsFormControls'
export function ClaudeAiConnectorsDefaultSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (value: Partial<GlobalSettings>) => void
}) {
  return (
    <SettingsSwitchRow
      label={translate(
        'studio.claudeAiConnectors.defaultTitle',
        'Load claude.ai connectors by default'
      )}
      description={translate(
        'studio.claudeAiConnectors.defaultHelp',
        'Used by Claude Agents that follow the default. Each Agent can override it.'
      )}
      checked={settings.claudeAiConnectorsDefaultEnabled ?? DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED}
      onChange={() =>
        updateSettings({
          claudeAiConnectorsDefaultEnabled: !(
            settings.claudeAiConnectorsDefaultEnabled ?? DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED
          )
        })
      }
    />
  )
}
