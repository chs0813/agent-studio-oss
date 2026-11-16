import { resolveEaselGatewayTransport } from './easel-gateway-runtime-environment'
import { readEaselVideoProviderKey, type EaselVideoVaultKey } from './easel-provider-vault'

const profiles = new Map<string, { settings: string[]; keys: EaselVideoVaultKey[] }>([
  [
    'minimax',
    {
      settings: ['MINIMAX_VIDEO_BASE_URL', 'MINIMAX_BASE_URL', 'MINIMAX_VIDEO_MODEL'],
      keys: ['MINIMAX_API_KEY']
    }
  ],
  [
    'agnes',
    {
      settings: ['AGNES_BASE_URL', 'AGNES_POLL_BASE', 'AGNES_MODEL', 'AGNES_SIZE'],
      keys: ['AGNES_API_KEY']
    }
  ],
  [
    'dashscope',
    { settings: ['DASHSCOPE_BASE_URL', 'DASHSCOPE_VIDEO_MODEL'], keys: ['DASHSCOPE_API_KEY'] }
  ],
  ['ark', { settings: ['ARK_BASE_URL', 'ARK_MODEL'], keys: ['ARK_API_KEY'] }],
  ['kling', { settings: ['KLING_BASE_URL'], keys: ['KLING_ACCESS_KEY', 'KLING_SECRET_KEY'] }],
  ['openai-compatible', { settings: ['VIDEO_BASE_URL', 'VIDEO_MODEL'], keys: ['VIDEO_API_KEY'] }],
  [
    'xhs-maas',
    {
      settings: ['XHS_MAAS_VIDEO_BASE', 'XHS_MAAS_T2V_MODEL', 'XHS_MAAS_I2V_MODEL'],
      keys: ['XHS_MAAS_API_KEY']
    }
  ]
])

export function createEaselAiVideoRuntimeEnvironment(input: {
  readSetting: (name: string) => string
  readSecret: (name: string) => string
  environment?: NodeJS.ProcessEnv
  readVaultKey?: (name: EaselVideoVaultKey) => Promise<string>
  readGatewayToken?: () => Promise<string>
  placeholder?: RegExp
  loadPlaceholder?: () => Promise<RegExp>
}): (request: unknown) => Promise<Record<string, string>> {
  return async (request) => {
    if (
      !request ||
      typeof request !== 'object' ||
      !('operation' in request) ||
      request.operation !== 'aivideo.generate'
    ) {
      return {}
    }
    const environment = input.environment ?? process.env
    const provider =
      'provider' in request && typeof request.provider === 'string'
        ? request.provider
        : input.readSetting('VIDEO_PROVIDER') || environment.VIDEO_PROVIDER || ''
    if (!provider || provider === 'auto') {
      const placeholder = input.placeholder ?? (await input.loadPlaceholder?.())
      if (
        ['VIDEO_BASE_URL', 'VIDEO_MODEL', 'VIDEO_API_KEY'].some((name) => {
          const value =
            (name === 'VIDEO_API_KEY' ? input.readSecret(name) : input.readSetting(name)) ||
            environment[name]
          return Boolean(value?.trim() && !placeholder?.test(value))
        })
      ) {
        return {}
      }
      const gateway = await resolveEaselGatewayTransport(environment, input.readGatewayToken)
      return gateway
        ? {
            VIDEO_PROVIDER: 'openai-compatible',
            VIDEO_MODEL: 'auto',
            VIDEO_BASE_URL: gateway.base,
            VIDEO_API_KEY: gateway.token
          }
        : {}
    }
    const profile = profiles.get(provider)
    if (!profile) {
      return {}
    }
    const placeholder = input.placeholder ?? (await input.loadPlaceholder?.())
    const usable = (value: string | undefined): boolean =>
      Boolean(value?.trim() && !placeholder?.test(value))
    const result: Record<string, string> = { VIDEO_PROVIDER: provider }
    for (const name of profile.settings) {
      let value = input.readSetting(name) || environment[name]
      if (
        !usable(value) &&
        (name === 'MINIMAX_VIDEO_BASE_URL' ||
          name === 'MINIMAX_BASE_URL' ||
          name === 'MINIMAX_VIDEO_MODEL')
      ) {
        value = await (input.readVaultKey ?? readEaselVideoProviderKey)(name)
      }
      if (usable(value) && value !== undefined) {
        result[name] = value
      }
    }
    for (const name of profile.keys) {
      const explicit = input.readSecret(name) || environment[name]
      const value = usable(explicit)
        ? explicit
        : await (input.readVaultKey ?? readEaselVideoProviderKey)(name)
      if (usable(value) && value !== undefined) {
        result[name] = value
      }
    }
    if (provider === 'openai-compatible' && Object.keys(result).length === 1) {
      const gateway = await resolveEaselGatewayTransport(environment, input.readGatewayToken)
      if (gateway) {
        return {
          VIDEO_PROVIDER: provider,
          VIDEO_MODEL: 'auto',
          VIDEO_BASE_URL: gateway.base,
          VIDEO_API_KEY: gateway.token
        }
      }
    }
    return result
  }
}
