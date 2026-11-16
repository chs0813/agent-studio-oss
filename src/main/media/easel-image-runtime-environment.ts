import { resolveEaselGatewayTransport } from './easel-gateway-runtime-environment'
export { readEaselGatewayToken } from './easel-gateway-runtime-environment'

const imageFields = [
  ['IMG_BASE_URL', 'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'BASE_URL'],
  ['IMG_MODEL', 'OPENAI_IMAGE_MODEL', 'IMAGE_MODEL', 'OPENAI_MODEL'],
  ['IMG_API_KEY', 'OPENAI_API_KEY', 'API_KEY'],
  ['IMG_API_KEY_HEADER'],
  ['IMG_API_VERSION'],
  ['IMG_NO_PROXY']
] as const

export function createEaselImageRuntimeEnvironment(input: {
  readSetting: (name: string) => string
  readSecret: (name: string) => string
  environment?: NodeJS.ProcessEnv
  readGatewayToken?: () => Promise<string>
  placeholder?: RegExp
  loadPlaceholder?: () => Promise<RegExp>
}): (request: unknown) => Promise<Record<string, string>> {
  return async (request) => {
    if (
      !request ||
      typeof request !== 'object' ||
      !('operation' in request) ||
      request.operation !== 'image.generate'
    ) {
      return {}
    }
    const environment = input.environment ?? process.env
    const placeholder = input.placeholder ?? (await input.loadPlaceholder?.())
    const resolved: Record<string, string> = {}
    for (const candidates of imageFields) {
      const primary = candidates[0]
      for (const name of candidates) {
        const value =
          (primary === 'IMG_API_KEY' ? input.readSecret(name) : input.readSetting(name)) ||
          environment[name] ||
          ''
        if (value.trim() && !placeholder?.test(value)) {
          resolved[primary] = value
          break
        }
      }
    }
    if (['IMG_BASE_URL', 'IMG_MODEL', 'IMG_API_KEY'].some((key) => Boolean(resolved[key]))) {
      return resolved
    }
    const gateway = await resolveEaselGatewayTransport(environment, input.readGatewayToken)
    if (!gateway) {
      return resolved
    }
    return {
      ...resolved,
      IMG_BASE_URL: gateway.base,
      IMG_MODEL: 'auto',
      IMG_API_KEY: gateway.token,
      IMG_NO_PROXY: '1'
    }
  }
}
