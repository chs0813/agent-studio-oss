import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { EASEL_PLUGIN_KEY } from '../../shared/plugins/plugin-bundled-identity'
import { PluginKvStore } from '../plugins/plugin-storage-store'
import type { EaselExecutionContext } from './easel-module-execution'

/** Native picker grants live in the existing private store, outside editable workspace receipts. */
export function createEaselMigrationSourceGrants(pluginsDataDir: string): {
  get(context: EaselExecutionContext): string[]
  add(context: EaselExecutionContext, directory: string): Promise<string>
} {
  const store = () => new PluginKvStore(pluginsDataDir, EASEL_PLUGIN_KEY, 'settings.json')
  const key = (context: EaselExecutionContext) =>
    `easel.migration.sources.${createHash('sha256')
      .update(JSON.stringify({ path: context.path, executionHostId: context.executionHostId }))
      .digest('hex')}`
  const get = (context: EaselExecutionContext): string[] => {
    const value = store().get(key(context))
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []
  }
  return {
    get,
    add: async (context, directory) => {
      const source = await realpath(directory)
      const result = store().set(key(context), [...new Set([...get(context), source])])
      if (!result.ok) {
        throw new Error(result.error)
      }
      return source
    }
  }
}
