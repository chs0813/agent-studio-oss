import {
  easelAccountReadSchema,
  easelAccountWriteSchema,
  type EaselAccountRequest,
  type EaselAccountResult
} from '../../shared/media/easel-platform-accounts'
import type { BoundPluginHostMethod } from './plugin-host-method-bindings'

export type PluginAccountHostServices = {
  execute(
    pluginId: string,
    request: EaselAccountRequest,
    workspaceSelector?: string
  ): Promise<EaselAccountResult>
}

export const PLUGIN_ACCOUNT_METHOD_HANDLERS: [string, BoundPluginHostMethod['handler']][] = [
  [
    'easel.accounts.read',
    async (params, { pluginId, services }) => {
      if (!services.accounts) {
        throw new Error('Platform account owner is unavailable on this host')
      }
      return services.accounts.execute(pluginId, easelAccountReadSchema.parse(params))
    }
  ],
  [
    'easel.accounts.write',
    async (params, { pluginId, services }) => {
      if (!services.accounts) {
        throw new Error('Platform account owner is unavailable on this host')
      }
      return services.accounts.execute(pluginId, easelAccountWriteSchema.parse(params))
    }
  ]
]
