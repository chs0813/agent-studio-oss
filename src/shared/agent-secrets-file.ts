import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The machine's shared provider key file. `AGENT_SECRETS_ENV_FILE` points elsewhere.
 */
export function agentSecretsFile(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.AGENT_SECRETS_ENV_FILE?.trim() ||
    join(env.HOME ?? homedir(), '.config', 'agent-secrets', 'providers.env')
  )
}

/** `NAME=value` entries of the key file; later lines win. A missing file yields nothing. */
export function readAgentSecretsFile(path = agentSecretsFile()): Map<string, string> {
  const entries = new Map<string, string>()
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return entries
  }
  for (const line of text.split('\n')) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line)
    if (match?.[1]) {
      entries.set(match[1], (match[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2'))
    }
  }
  return entries
}
