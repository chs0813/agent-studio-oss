import type { PluginHostListEntry } from '../../../../preload/api-types'
import type { PluginWorkshopEntry } from '../../../../shared/plugins/plugin-workshop-contribution'

export type WorkshopCatalogueEntry = PluginWorkshopEntry & {
  key: string
  pluginName: string
  status: PluginHostListEntry['status']
  available: boolean
}

export function collectWorkshops(
  plugins: readonly PluginHostListEntry[]
): WorkshopCatalogueEntry[] {
  return plugins.flatMap((plugin) =>
    (plugin.workshops ?? []).map((workshop) => ({
      ...workshop,
      key: `${plugin.pluginKey}/${workshop.id}`,
      pluginName: plugin.name,
      status: plugin.needsReconsent ? 'pending' : plugin.status,
      available:
        !plugin.needsReconsent &&
        ['running', 'restarting', 'idle'].includes(plugin.status) &&
        plugin.panels.some(
          (panel) => panel.id === workshop.panelId && panel.tabKey === workshop.tabKey
        )
    }))
  )
}
