import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import { fetchClaudeOAuthUsage } from '../rate-limits/claude-oauth-usage-request'
import { readClaudeQuotaCredentials } from './claude-quota-identity'
import { nativeCliEnvironment } from './native-cli-session-launch'
import { sameNativeQuotaIdentity } from './native-quota-identity'

/** Direct existing OAuth usage fetch: no account switching, auth repair, CLI launch or clock-only recovery. */
export async function probeClaudeQuotaRecovery(expected: NativeQuotaIdentity): Promise<boolean> {
  if (expected.provider !== 'claude') {
    return false
  }
  try {
    const credentials = await readClaudeQuotaCredentials(nativeCliEnvironment('claude'))
    if (!credentials || !sameNativeQuotaIdentity(credentials.identity, expected)) {
      return false
    }
    const usage = await fetchClaudeOAuthUsage(credentials.token)
    const current = await readClaudeQuotaCredentials(nativeCliEnvironment('claude'))
    if (
      !sameNativeQuotaIdentity(current?.identity ?? null, expected) ||
      usage.provider !== 'claude' ||
      usage.status !== 'ok' ||
      !usage.session ||
      !usage.weekly
    ) {
      return false
    }
    return [usage.session, usage.weekly, usage.fableWeekly].every(
      (window) =>
        !window ||
        (Number.isFinite(window.usedPercent) && window.usedPercent >= 0 && window.usedPercent < 100)
    )
  } catch {
    return false
  }
}
