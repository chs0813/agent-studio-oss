import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { join } from 'node:path'
import { EASEL_PLUGIN_KEY } from '../../shared/plugins/plugin-bundled-identity'
import {
  easelServiceCatalogueSchema,
  type EaselServiceCatalogue,
  type EaselServiceConfiguration,
  type EaselServiceUpdate
} from '../../shared/media/easel-service-configuration'
import type { PluginHostServices } from '../plugins/plugin-host-methods'
import {
  EASEL_UPSTREAM_CHECK_KEY,
  easelUpstreamCheckSchema,
  easelUpstreamVersionSchema
} from '../../shared/media/easel-upstream'

type Stores = Pick<PluginHostServices, 'settings' | 'secrets'>
type Field = EaselServiceCatalogue['groups'][number]['providers'][number]['keys'][number]
const storageKey = (env: string): string => `easel.service.${env}`

/** Original metadata; existing plugin stores remain the only configuration/credential owners. */
export function createEaselServiceConfiguration(bundleRoot: string): {
  read(pluginId: string, stores: Stores): Promise<EaselServiceConfiguration>
  update(
    pluginId: string,
    stores: Stores,
    request: EaselServiceUpdate,
    secret: boolean
  ): Promise<EaselServiceConfiguration>
} {
  async function catalogue(pluginId: string): Promise<EaselServiceCatalogue> {
    if (pluginId !== EASEL_PLUGIN_KEY) {
      throw new Error('This configuration belongs to Easel')
    }
    return easelServiceCatalogueSchema.parse(
      JSON.parse(await readFile(join(bundleRoot, 'modules/vendor/service-catalogue.json'), 'utf8'))
    )
  }
  function value(pluginId: string, stores: Stores, field: Field, name: string): string {
    if (field.secret) {
      const result = stores.secrets.get(pluginId, storageKey(name))
      if (!result.ok) {
        throw new Error(result.error)
      }
      return result.value ?? ''
    }
    const raw = stores.settings.getAll(pluginId)[storageKey(name)]
    return typeof raw === 'string' ? raw : ''
  }
  function describe(
    pluginId: string,
    stores: Stores,
    spec: EaselServiceCatalogue
  ): EaselServiceConfiguration {
    const placeholder = new RegExp(spec.placeholderPattern, spec.placeholderIgnoreCase ? 'i' : '')
    const fieldStatus = (field: Field) => {
      const candidates = [field.env, ...field.aliases].map((name) => ({
        name,
        value: value(pluginId, stores, field, name).trim()
      }))
      const effective = candidates.find(
        (item) => item.value !== '' && !placeholder.test(item.value)
      )
      return {
        ...field,
        configured: Boolean(effective),
        configuredVia: effective?.name ?? null,
        ...(field.secret ? {} : { value: effective?.value ?? candidates[0].value })
      }
    }
    return {
      kind: 'easel_service_configuration',
      connectionStatus: 'not_checked',
      groups: spec.groups.map((group) => {
        const providers = group.providers.map((provider) => {
          const keys = provider.keys.map(fieldStatus)
          return {
            ...provider,
            keys,
            configured: keys.filter((key) => key.required).every((key) => key.configured)
          }
        })
        return {
          ...group,
          settings: group.settings.map(fieldStatus),
          providers,
          configured: providers.some((provider) => provider.configured)
        }
      })
    }
  }
  return {
    read: async (pluginId, stores) => {
      const result = describe(pluginId, stores, await catalogue(pluginId))
      const metadata: unknown = JSON.parse(
        await readFile(join(bundleRoot, 'modules/vendor/UPSTREAM.json'), 'utf8')
      )
      const pin = z
        .object({ commit: z.string(), committedAt: z.string().optional() })
        .parse(metadata)
      const check = easelUpstreamCheckSchema.safeParse(
        stores.settings.getAll(pluginId)[EASEL_UPSTREAM_CHECK_KEY]
      )
      return {
        ...result,
        upstream: easelUpstreamVersionSchema.parse({
          ...pin,
          committedAt: pin.committedAt ?? null,
          lastCheck: check.success ? check.data : null
        })
      }
    },
    update: async (pluginId, stores, request, secret) => {
      const spec = await catalogue(pluginId)
      const fields = spec.groups.flatMap((group) => [
        ...group.settings,
        ...group.providers.flatMap((provider) => provider.keys)
      ])
      const field = fields.find(
        (item) => item.env === request.env || item.aliases.includes(request.env)
      )
      if (!field || field.secret !== secret) {
        throw new Error('Unknown configuration field or storage permission')
      }
      const pattern = ['WECHAT_ACCOUNT_NAME', 'WECHAT_AUTHOR'].includes(request.env)
        ? /^\P{Cc}{0,180}$/u
        : new RegExp(`^(?:${spec.valuePattern})$`)
      if (!pattern.test(request.value)) {
        throw new Error('Configuration contains unsupported characters')
      }
      if (field.choices.length && request.value && !field.choices.includes(request.value)) {
        throw new Error('Select a registered configuration option')
      }
      if (secret && request.value === '') {
        stores.secrets.delete(pluginId, storageKey(request.env))
      } else {
        const result = secret
          ? stores.secrets.set(pluginId, storageKey(request.env), request.value)
          : stores.settings.set(pluginId, storageKey(request.env), request.value)
        if (!result.ok) {
          throw new Error(result.error)
        }
      }
      return describe(pluginId, stores, spec)
    }
  }
}
