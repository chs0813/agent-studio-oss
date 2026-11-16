import { isOfficialPluginIdentity } from './plugin-marketplace'

export const EASEL_PLUGIN_KEY = 'agent-studio.easel'

const STUDIO_CORE_PLUGIN_PREFIX = 'agent-studio.'

/** Packaged Studio content has its own identity, separate from upstream marketplace trust. */
export function isBundledPluginIdentity(pluginKey: string): boolean {
  return pluginKey === EASEL_PLUGIN_KEY || isOfficialPluginIdentity(pluginKey)
}

/** Studio's own packaged plugins are product code, not extensions: once installed
 *  from the release bundle they activate without the experimental plugin switch
 *  or a consent prompt. Orca official and third-party plugins keep both gates. */
export function isStudioCorePluginIdentity(pluginKey: string): boolean {
  return pluginKey.startsWith(STUDIO_CORE_PLUGIN_PREFIX) && isBundledPluginIdentity(pluginKey)
}
