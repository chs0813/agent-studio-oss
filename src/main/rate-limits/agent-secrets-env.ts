import { readAgentSecretsFile } from '../../shared/agent-secrets-file'

/**
 * One `NAME=value` entry from the process environment or the machine's shared provider key file,
 * read only for keys a user has not entered in Studio. A missing file simply yields nothing.
 */
export function readAgentSecret(name: string): string | null {
  const fromEnv = process.env[name]?.trim()
  if (fromEnv) {
    return fromEnv
  }
  return readAgentSecretsFile().get(name) || null
}
