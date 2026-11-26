import type { ProviderRateLimits } from '../../shared/rate-limit-types'
import {
  attemptClaudeOauthRefresh,
  hasOauthTokenExpired,
  isOauthTokenExpiring,
  type ClaudeOauthRefreshOutcome
} from '../claude-accounts/oauth-refresh'
import {
  readClaudeManagedCredentialsJson,
  resolveClaudeManagedCredentialsLocation,
  writeClaudeManagedCredentialsJson,
  type InactiveClaudeAccount
} from './claude-managed-account-credentials'
import { fetchClaudeManagedUsagePanelSupplement } from './claude-managed-usage-panel'
import { newerSwiftBarClaudeCredentials } from '../claude-accounts/swiftbar-claude-credentials'
import { parseClaudeOAuthCredentialsJson } from './claude-oauth-credentials'
import { fetchClaudeOAuthUsage } from './claude-oauth-usage-request'
import type { ClaudeManagedAccountUsageOptions } from './claude-usage-fetch-options'
import {
  abortedClaudeRateLimitResult,
  canSupplementClaudeOAuthUsage,
  mergeClaudeUsageWindows,
  warnClaudeUsageFetchFailure
} from './claude-usage-result'

// Why: nothing else renews the login of an account that is not signed in, so it would sit expired
// until the moment rotation needs it. Renewing early leaves room for the endpoint to be down.
const INACTIVE_TOKEN_RENEW_WINDOW_MS = 2 * 60 * 60 * 1000

const RENEWAL_FAILURE_MESSAGE: Record<NonNullable<ClaudeOauthRefreshOutcome['failure']>, string> = {
  rate_limited: 'Claude is rate limiting login renewal; retrying automatically.',
  rejected: 'Claude refused this login. Sign in to this account again.',
  unavailable: 'Could not reach Claude to renew this login; retrying automatically.'
}

function noClaudeManagedCredentialsResult(): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error: 'No credentials',
    status: 'error',
    loginUnusable: true
  }
}

export async function fetchInactiveClaudeAccountUsage(
  account: InactiveClaudeAccount,
  options: ClaudeManagedAccountUsageOptions = {}
): Promise<ProviderRateLimits> {
  if (options.signal?.aborted) {
    return abortedClaudeRateLimitResult()
  }
  const location = resolveClaudeManagedCredentialsLocation(account)
  let credentialsJson = location ? await readClaudeManagedCredentialsJson(location) : null
  if (options.signal?.aborted) {
    return abortedClaudeRateLimitResult()
  }
  if (!location || !credentialsJson) {
    return noClaudeManagedCredentialsResult()
  }

  const shouldRenew = isOauthTokenExpiring(
    credentialsJson,
    Date.now(),
    INACTIVE_TOKEN_RENEW_WINDOW_MS
  )
  const adopted = shouldRenew
    ? newerSwiftBarClaudeCredentials(account.managedAuthPath, credentialsJson)
    : null
  if (adopted) {
    await writeClaudeManagedCredentialsJson(location, adopted).catch(() => undefined)
    credentialsJson = adopted
  }
  let token = parseClaudeOAuthCredentialsJson(credentialsJson, 'credentials-file').token
  if (isOauthTokenExpiring(credentialsJson, Date.now(), INACTIVE_TOKEN_RENEW_WINDOW_MS)) {
    const { credentials: refreshed, failure } = await attemptClaudeOauthRefresh(credentialsJson)
    if (options.signal?.aborted) {
      return abortedClaudeRateLimitResult()
    }
    // Why: an expired token only earns a misleading "re-authenticate" from the usage API.
    if (failure && hasOauthTokenExpired(credentialsJson)) {
      return { ...noClaudeManagedCredentialsResult(), error: RENEWAL_FAILURE_MESSAGE[failure] }
    }
    if (refreshed) {
      try {
        await writeClaudeManagedCredentialsJson(location, refreshed)
      } catch {
        // Keep the refreshed token for this fetch; a later poll can persist it.
      }
      credentialsJson = refreshed
      token = parseClaudeOAuthCredentialsJson(refreshed, 'credentials-file').token
    }
  }

  if (!token) {
    return noClaudeManagedCredentialsResult()
  }
  const oauthLimits = await fetchClaudeOAuthUsage(token, options.signal)
  if (options.signal?.aborted) {
    return abortedClaudeRateLimitResult()
  }
  if (
    !canSupplementClaudeOAuthUsage({
      oauthLimits,
      authPreparation: undefined,
      allowUsagePanelSupplement: options.allowUsagePanelSupplement === true
    })
  ) {
    return oauthLimits
  }

  try {
    return mergeClaudeUsageWindows(
      oauthLimits,
      await fetchClaudeManagedUsagePanelSupplement({
        account,
        location,
        credentialsJson,
        oauthLimits,
        networkProxySettings: options.networkProxySettings,
        signal: options.signal
      })
    )
  } catch (error) {
    warnClaudeUsageFetchFailure(
      undefined,
      parseClaudeOAuthCredentialsJson(credentialsJson, 'credentials-file'),
      error
    )
    return oauthLimits
  }
}
