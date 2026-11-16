import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Reuse the existing transport credential owner; never source shell text. */
export async function readEaselGatewayToken(): Promise<string> {
  try {
    const text = await readFile(
      join(homedir(), '.config', 'agent-secrets', 'providers.env'),
      'utf8'
    )
    const line = text
      .split(/\r?\n/)
      .find((value) => /^\s*(?:export\s+)?AGENT_GATEWAY_CLIENT_TOKEN\s*=/.test(value))
    const value = line?.slice(line.indexOf('=') + 1).trim() ?? ''
    return value.replace(/^(['"])(.*)\1$/, '$2')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return ''
    }
    throw new Error('The existing Gateway credential vault could not be read', { cause: error })
  }
}

export async function resolveEaselGatewayTransport(
  environment: NodeJS.ProcessEnv,
  readToken: () => Promise<string> = readEaselGatewayToken
): Promise<{ base: string; token: string } | undefined> {
  const token = await readToken()
  if (!token) {
    return undefined
  }
  const url = new URL(environment.ORCA_EASEL_GATEWAY_BASE_URL ?? 'http://127.0.0.1:18788/v1')
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error('Gateway credential reuse requires the configured loopback Gateway')
  }
  return { base: url.href.replace(/\/$/, ''), token }
}

export function createEaselAudioRuntimeEnvironment(input: {
  readSetting: (name: string) => string
  readSecret: (name: string) => string
  environment?: NodeJS.ProcessEnv
  readGatewayToken?: () => Promise<string>
  placeholder?: RegExp
  loadPlaceholder?: () => Promise<RegExp>
}) {
  const environment = input.environment ?? process.env
  return async (request: unknown): Promise<Record<string, string>> => {
    if (!request || typeof request !== 'object' || !('operation' in request)) {
      return {}
    }
    const music = request.operation === 'music.run'
    const speech = request.operation === 'tts.run'
    const voice = request.operation === 'voice.clone'
    if (!music && !speech && !voice) {
      return {}
    }
    if (music && (!('provider' in request) || request.provider !== 'agent-gateway')) {
      return {}
    }
    if (voice && (!('provider' in request) || request.provider !== 'openai-compatible')) {
      return {}
    }
    if (
      speech &&
      'parameters' in request &&
      request.parameters &&
      typeof request.parameters === 'object'
    ) {
      const parameters = request.parameters
      if ('engine' in parameters && parameters.engine === 'edge') {
        return {}
      }
      if (
        'voice' in parameters &&
        typeof parameters.voice === 'string' &&
        /-.*Neural$/.test(parameters.voice) &&
        (!('engine' in parameters) || parameters.engine === 'auto')
      ) {
        return {}
      }
    }
    const prefix = music ? 'MUSIC' : 'VOICE'
    const fields = music
      ? ['BASE_URL', 'MODEL', 'API_KEY']
      : ['PROVIDER', 'BASE_URL', 'MODEL', 'API_KEY', 'NARRATOR_VOICE_ID', 'INSTRUCT_MODE']
    const placeholder = input.placeholder ?? (await input.loadPlaceholder?.())
    const resolved: Record<string, string> = {}
    for (const field of fields) {
      const name = `${prefix}_${field}`
      const value =
        (field === 'API_KEY' ? input.readSecret(name) : input.readSetting(name)) ||
        environment[name]
      if (value?.trim() && !placeholder?.test(value)) {
        resolved[name] = value
      }
    }
    // A partial direct contract must never acquire the Gateway credential.
    if (Object.keys(resolved).length) {
      return resolved
    }
    const gateway = await resolveEaselGatewayTransport(environment, input.readGatewayToken)
    if (!gateway) {
      return {}
    }
    return {
      [`${prefix}_BASE_URL`]: gateway.base,
      [`${prefix}_MODEL`]: 'auto',
      [`${prefix}_API_KEY`]: gateway.token,
      ...(music ? {} : { VOICE_PROVIDER: 'openai-compatible' })
    }
  }
}
