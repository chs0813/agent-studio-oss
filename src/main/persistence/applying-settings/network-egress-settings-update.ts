import type { GlobalSettings } from '../../../shared/global-settings-types'
import { NetworkEgressConfigSchema } from '../../../shared/network-egress'
import { networkEgressProxySecretSlot } from '../../protected-secret-persistence'
import type { SettingsMutationOperations } from './settings-update'

export function updateNetworkEgressSettings(
  operations: SettingsMutationOperations,
  updates: Partial<GlobalSettings>,
  sanitizedUpdates: Partial<GlobalSettings>
): void {
  if ('networkEgresses' in updates || 'networkEgressBindings' in updates) {
    const previous = operations.state.settings.networkEgresses ?? []
    const config = NetworkEgressConfigSchema.parse({
      networkEgresses: 'networkEgresses' in updates ? updates.networkEgresses : previous,
      networkEgressBindings:
        'networkEgressBindings' in updates
          ? updates.networkEgressBindings
          : operations.state.settings.networkEgressBindings
    })
    for (const exit of config.networkEgresses) {
      // An existing unreadable secret retains its ciphertext; a new empty endpoint cannot run.
      if (!exit.proxyUrl && !previous.some((old) => old.id === exit.id && !old.proxyUrl)) {
        throw new Error('network_egress_proxy_required')
      }
    }
    sanitizedUpdates.networkEgresses = config.networkEgresses
    sanitizedUpdates.networkEgressBindings = config.networkEgressBindings
    for (const exit of previous) {
      if (!config.networkEgresses.some((next) => next.id === exit.id)) {
        operations.removeRetainedBlob(networkEgressProxySecretSlot(exit.id))
      }
    }
  }
}
