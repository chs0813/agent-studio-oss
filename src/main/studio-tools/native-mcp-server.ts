import { z } from 'zod'
import { StudioMcpServerSchema, type StudioMcpServer } from '../../shared/studio-mcp'
import { GROK_ROOM_MCP_NAME_PREFIX } from '../native-session/grok-acp-mcp'

const object = z.record(z.string(), z.unknown())
const strings = z.record(z.string(), z.string())

export function assertPublicMcpServerName(name: string): void {
  const namespace = name.trim()
  if (namespace === 'studio_room' || namespace.startsWith(GROK_ROOM_MCP_NAME_PREFIX)) {
    throw new Error('studio_mcp_reserved_server_name')
  }
}

function inheritedEnv(names: unknown, env: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {}
  for (const name of z.array(z.string()).parse(names ?? [])) {
    const value = env[name]
    if (value === undefined) {
      throw new Error('studio_mcp_source_environment_missing')
    }
    result[name] = value
  }
  return result
}

/** Native restrictions without an equivalent in all target protocols must not disappear. */
export function normalizeNativeMcpServer(
  provider: 'claude' | 'codex',
  input: unknown,
  env: NodeJS.ProcessEnv
): StudioMcpServer {
  const outer = object.parse(input)
  if (outer.enabled === false || outer.disabled === true) {
    throw new Error('studio_mcp_source_disabled')
  }
  const raw = provider === 'codex' ? object.parse(outer.transport) : outer
  const permitted =
    provider === 'codex'
      ? ['name', 'enabled', 'transport', 'auth_status']
      : ['type', 'command', 'args', 'env', 'url', 'headers', 'disabled', 'enabled']
  if (Object.keys(outer).some((key) => !permitted.includes(key) && outer[key] != null)) {
    throw new Error('studio_mcp_source_options_unsupported')
  }
  const type = raw.type ?? 'stdio'
  if (type === 'stdio') {
    if (
      Object.keys(raw).some(
        (key) =>
          !['type', 'command', 'args', 'env', 'env_vars', 'cwd', 'disabled', 'enabled'].includes(
            key
          ) && raw[key] != null
      ) ||
      raw.cwd != null
    ) {
      throw new Error('studio_mcp_source_options_unsupported')
    }
    const values = { ...strings.parse(raw.env ?? {}), ...inheritedEnv(raw.env_vars, env) }
    if (provider === 'claude') {
      for (const [key, value] of Object.entries(values)) {
        values[key] = expandClaude(value, env)
      }
    }
    return StudioMcpServerSchema.parse({
      transport: 'stdio',
      command:
        provider === 'claude' && typeof raw.command === 'string'
          ? expandClaude(raw.command, env)
          : raw.command,
      args: z
        .array(z.string())
        .parse(raw.args ?? [])
        .map((arg) => (provider === 'claude' ? expandClaude(arg, env) : arg)),
      ...(Object.keys(values).length ? { env: values } : {})
    })
  }
  if (['http', 'streamable_http', 'sse'].includes(String(type))) {
    if (
      Object.keys(raw).some(
        (key) =>
          ![
            'type',
            'url',
            'headers',
            'http_headers',
            'env_http_headers',
            'bearer_token_env_var',
            'disabled',
            'enabled'
          ].includes(key) && raw[key] != null
      )
    ) {
      throw new Error('studio_mcp_source_options_unsupported')
    }
    const headers = strings.parse(
      provider === 'claude' ? (raw.headers ?? {}) : (raw.http_headers ?? {})
    )
    for (const [key, variable] of Object.entries(strings.parse(raw.env_http_headers ?? {}))) {
      const value = env[variable]
      if (value === undefined) {
        throw new Error('studio_mcp_source_environment_missing')
      }
      headers[key] = value
    }
    if (typeof raw.bearer_token_env_var === 'string') {
      const value = env[raw.bearer_token_env_var]
      if (!value) {
        throw new Error('studio_mcp_source_environment_missing')
      }
      headers.Authorization = `Bearer ${value}`
    }
    if (provider === 'claude') {
      for (const [key, value] of Object.entries(headers)) {
        headers[key] = expandClaude(value, env)
      }
    }
    return StudioMcpServerSchema.parse({
      transport: type === 'sse' ? 'sse' : 'http',
      url:
        provider === 'claude' && typeof raw.url === 'string' ? expandClaude(raw.url, env) : raw.url,
      ...(Object.keys(headers).length ? { headers } : {})
    })
  }
  throw new Error('studio_mcp_transport_unsupported')
}

function expandClaude(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (_match, name: string, fallback: string | undefined) => {
      const expanded = env[name] ?? fallback
      if (expanded === undefined) {
        throw new Error('studio_mcp_source_environment_missing')
      }
      return expanded
    }
  )
}

export function claudeMcpServer(server: StudioMcpServer): Record<string, unknown> {
  if (server.transport === 'stdio') {
    return {
      command: server.command,
      args: server.args,
      ...(server.env ? { env: server.env } : {})
    }
  }
  return {
    type: server.transport,
    url: server.url,
    ...(server.headers ? { headers: server.headers } : {})
  }
}

export function codexMcpServer(server: StudioMcpServer): Record<string, unknown> {
  if (server.transport === 'sse') {
    throw new Error('studio_mcp_transport_unsupported')
  }
  if (server.transport === 'stdio') {
    return {
      command: server.command,
      args: server.args,
      ...(server.env ? { env: server.env } : {})
    }
  }
  return { url: server.url, ...(server.headers ? { http_headers: server.headers } : {}) }
}
