import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ClaudeRuntimeAuthPreparation } from './runtime-auth-service'

const GATEWAY_PROFILE_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY',
  'NO_PROXY'
] as const

type GatewayProfileEnvKey = (typeof GATEWAY_PROFILE_ENV_KEYS)[number]

export type ClaudeGatewayRuntimeOptions = {
  homeDir?: string
  profilePath?: string
  readFile?: (path: string) => string
}

/**
 * Builds the Claude CLI environment for the user-managed Agent Gateway route.
 *
 * The profile remains the credential authority. Orca only reads an allowlist at
 * launch time; it never writes the provider config root, Claude credentials,
 * or either Claude Keychain service.
 */
export function getClaudeGatewayRuntimePreparation(
  options: ClaudeGatewayRuntimeOptions = {}
): ClaudeRuntimeAuthPreparation {
  const homeDir = options.homeDir ?? homedir()
  const profilePath = options.profilePath ?? join(homeDir, '.config', 'claude-cli', 'gateway.env')
  const readFile = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  const profile = parseGatewayProfile(readFile(profilePath))

  const baseUrl = requiredProfileValue(profile, 'ANTHROPIC_BASE_URL', profilePath)
  assertLoopbackGatewayUrl(baseUrl, profilePath)
  requiredProfileValue(profile, 'ANTHROPIC_AUTH_TOKEN', profilePath)

  return {
    // This names the existing provider-owned root for read-only discovery only.
    // No Studio-mode path writes this directory or its Keychain counterpart.
    configDir: join(homeDir, '.claude'),
    runtime: 'host',
    wslDistro: null,
    wslLinuxConfigDir: null,
    envPatch: {
      ...profile,
      // Keep gateway credentials out of Bash, hooks and MCP child processes.
      CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1'
    },
    stripAuthEnv: false,
    supportsUsageFetch: false,
    provenance: 'agent-gateway:claude-code'
  }
}

function parseGatewayProfile(contents: string): Partial<Record<GatewayProfileEnvKey, string>> {
  const profile: Partial<Record<GatewayProfileEnvKey, string>> = {}
  const allowedKeys = new Set<string>(GATEWAY_PROFILE_ENV_KEYS)
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const match = line.match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/)
    if (!match || !allowedKeys.has(match[1])) {
      continue
    }
    const value = unquoteEnvValue(match[2].trim())
    if (value) {
      profile[match[1] as GatewayProfileEnvKey] = value
    }
  }
  return profile
}

function unquoteEnvValue(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1)
  }
  return value
}

function requiredProfileValue(
  profile: Partial<Record<GatewayProfileEnvKey, string>>,
  key: GatewayProfileEnvKey,
  profilePath: string
): string {
  const value = profile[key]
  if (!value) {
    throw new Error(`Claude Agent Gateway profile is missing ${key}: ${profilePath}`)
  }
  return value
}

function assertLoopbackGatewayUrl(value: string, profilePath: string): void {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(
      `Claude Agent Gateway profile has an invalid ANTHROPIC_BASE_URL: ${profilePath}`
    )
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]', '::1', 'localhost'].includes(url.hostname)
  ) {
    throw new Error(`Claude Agent Gateway URL must use a local gateway: ${profilePath}`)
  }
}
