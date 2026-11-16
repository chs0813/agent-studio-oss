import {
  getPluginActivationState,
  type PluginActivationState,
  type PluginConsentLists
} from '../../shared/plugins/plugin-consent-state'
import {
  isInvalidDiscoveredPlugin,
  type DiscoveredPlugin,
  type ValidDiscoveredPlugin
} from './plugin-discovery'

type PluginActivationSubject = Pick<
  ValidDiscoveredPlugin,
  'pluginKey' | 'consentFingerprint' | 'studioCore'
>

export function snapshotPluginConsentLists(source: {
  getPluginConsents: () => Record<string, string>
  getDisabledPlugins: () => string[]
}): PluginConsentLists {
  return {
    pluginConsents: source.getPluginConsents(),
    disabledPlugins: source.getDisabledPlugins()
  }
}

/** The single activation decision. Studio core plugins ship inside the app and
 *  only honour the user's disable; everything else needs the experimental
 *  plugin switch and consent to the current fingerprint. */
export function resolvePluginActivationState(
  enabled: boolean,
  plugin: PluginActivationSubject,
  lists: PluginConsentLists
): PluginActivationState {
  if (plugin.studioCore) {
    return lists.disabledPlugins.includes(plugin.pluginKey) ? 'disabled' : 'approved'
  }
  if (!enabled) {
    return 'disabled'
  }
  return getPluginActivationState(plugin.pluginKey, plugin.consentFingerprint, lists)
}

/** Activation read from current settings at call time. */
export function resolveLivePluginActivationState(
  source: Parameters<typeof snapshotPluginConsentLists>[0] & {
    isPluginSystemEnabled: () => boolean
  },
  plugin: PluginActivationSubject
): PluginActivationState {
  return resolvePluginActivationState(
    source.isPluginSystemEnabled(),
    plugin,
    snapshotPluginConsentLists(source)
  )
}

export function isPluginApproved(
  enabled: boolean,
  plugin: ValidDiscoveredPlugin,
  lists: PluginConsentLists
): boolean {
  return resolvePluginActivationState(enabled, plugin, lists) === 'approved'
}

/** With the experimental switch off only Studio core plugins exist: no other
 *  plugin is listed, panelled or able to run. */
export function selectActivePluginSet(
  enabled: boolean,
  discovered: DiscoveredPlugin[]
): DiscoveredPlugin[] {
  return enabled
    ? discovered
    : discovered.filter((plugin) => !isInvalidDiscoveredPlugin(plugin) && plugin.studioCore)
}
