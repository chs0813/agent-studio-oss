import { readClaudeOAuthCredentials } from '../rate-limits/claude-oauth-credentials'
import { nativeQuotaIdentity } from './native-quota-identity'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'

/** Reuse the native credential reader; an unavailable identity must not group unrelated accounts. */
export async function readClaudeQuotaIdentity(
  env: NodeJS.ProcessEnv
): Promise<NativeQuotaIdentity | null> {
  return (await readClaudeQuotaCredentials(env))?.identity ?? null
}

/** Credential material stays inside the main-process auth/probe boundary. */
export async function readClaudeQuotaCredentials(
  env: NodeJS.ProcessEnv
): Promise<{ token: string; identity: NativeQuotaIdentity } | null> {
  if (env.CLAUDE_CODE_OAUTH_TOKEN?.trim()) {
    return {
      token: env.CLAUDE_CODE_OAUTH_TOKEN,
      identity: nativeQuotaIdentity('claude', env.CLAUDE_CODE_OAUTH_TOKEN)!
    }
  }
  try {
    const configDir = env.CLAUDE_CONFIG_DIR?.trim()
    const credentials = await readClaudeOAuthCredentials(
      configDir
        ? {
            credentialsFileConfigDir: configDir,
            keychainConfigDir: configDir
          }
        : undefined
    )
    const account = credentials.accountIdentity
    const identity = nativeQuotaIdentity(
      'claude',
      account
        ? JSON.stringify(['account', account.accountUuid, account.organizationUuid])
        : credentials.token
    )
    return identity && credentials.token ? { token: credentials.token, identity } : null
  } catch {
    return null
  }
}
