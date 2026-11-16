import type { FeatureInteractionId } from '../../../../shared/feature-interactions'
import type { SettingsNavigationTarget } from '@/lib/settings-navigation-types'

/** Status-bar "Manage Remote Hosts…" uses the same Settings entry as the gear. */
export function openRemoteHostsSettings(opener: {
  openSettingsPage: () => void
  openSettingsTarget: (target: SettingsNavigationTarget) => void
  recordFeatureInteraction: (id: FeatureInteractionId) => void
}): void {
  opener.recordFeatureInteraction('ssh')
  opener.openSettingsTarget({ pane: 'servers', repoId: null })
  opener.openSettingsPage()
}
