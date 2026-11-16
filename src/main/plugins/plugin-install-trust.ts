import type { PluginInstallSource } from '../../shared/plugins/plugin-install-lockfile'
import {
  isOfficialOrganizationGitSource,
  isReservedPluginIdentity
} from '../../shared/plugins/plugin-marketplace'
import { isBundledPluginIdentity } from '../../shared/plugins/plugin-bundled-identity'

export function pluginInstallTrustError(
  pluginKey: string,
  source: PluginInstallSource
): string | null {
  if (source.kind === 'bundled') {
    return source.bundleId === pluginKey && isBundledPluginIdentity(pluginKey)
      ? null
      : 'unsupported bundled plugin identity'
  }
  if (!isReservedPluginIdentity(pluginKey)) {
    return null
  }
  if (source.kind === 'local-path') {
    return `reserved plugin identity ${pluginKey} cannot be installed from a local path`
  }
  const url = source.kind === 'git' ? source.url : source.plugin.url
  return isOfficialOrganizationGitSource(url)
    ? null
    : `reserved plugin identity ${pluginKey} must resolve to the stablyai organization`
}
