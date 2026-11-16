import { useState } from 'react'
import { AccountsPane } from '../settings/AccountsPane'
import { useAppStore } from '@/store'
import { useWindowsTerminalCapabilities } from '@/lib/windows-terminal-capabilities'
import { translate } from '@/i18n/i18n'
import type { GlobalSettings } from '../../../../shared/global-settings-types'
export function SubscriptionAccountConnections(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const fetchSettings = useAppStore((state) => state.fetchSettings)
  const capabilities = useWindowsTerminalCapabilities(true)
  const [failed, setFailed] = useState(false)
  const updateSettings = (updates: Partial<GlobalSettings>) => {
    setFailed(false)
    void window.api.settings
      .set(updates)
      .then(() => fetchSettings())
      .catch(() => setFailed(true))
  }
  if (!settings) {
    return <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>
  }
  return (
    <div className="space-y-3">
      {failed ? (
        <p role="alert">
          {translate(
            'agentStudio.dataPages.subscriptions.saveFailed',
            'Could not save settings. Previous values are preserved.'
          )}
        </p>
      ) : null}
      <AccountsPane
        searchQueryOverride=""
        settings={settings}
        updateSettings={updateSettings}
        wslSupportedPlatform={capabilities.hostPlatform === 'win32'}
        wslAvailable={capabilities.wslAvailable}
        wslDistros={capabilities.wslDistros}
        wslCapabilitiesLoading={capabilities.isLoading}
        accountOwnerPlatform={capabilities.hostPlatform}
      />
    </div>
  )
}
