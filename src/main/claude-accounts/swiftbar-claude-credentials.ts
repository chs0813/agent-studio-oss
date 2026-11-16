import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The machine's SwiftBar account switcher keeps one credential file per account,
 * `~/.claude-keychain-<email>.json`, in the same `{ claudeAiOauth }` shape Claude Code stores.
 * A refresh token is single-use: whichever tool refreshes first invalidates the other's copy.
 * So before Studio refreshes an expired managed copy, it takes the switcher's copy when that one
 * is newer for the same account, instead of spending a token the switcher already rotated.
 */
export function newerSwiftBarClaudeCredentials(
  managedAuthPath: string,
  credentialsJson: string,
  home = homedir()
): string | null {
  if (process.platform !== 'darwin') {
    return null
  }
  try {
    const account: unknown = JSON.parse(
      readFileSync(join(managedAuthPath, 'oauth-account.json'), 'utf8')
    )
    const email =
      typeof account === 'object' && account !== null && 'emailAddress' in account
        ? account.emailAddress
        : null
    if (typeof email !== 'string' || !/^[^/\\\s]+@[^/\\\s]+$/.test(email)) {
      return null
    }
    const file = join(home, `.claude-keychain-${email}.json`)
    if (!existsSync(file)) {
      return null
    }
    const external = readFileSync(file, 'utf8')
    const theirs = oauthOf(external)
    const ours = oauthOf(credentialsJson)
    if (!theirs || theirs.refreshToken === ours?.refreshToken) {
      return null
    }
    return theirs.expiresAt > (ours?.expiresAt ?? 0) ? external : null
  } catch {
    return null
  }
}

function oauthOf(json: string): { refreshToken: string; expiresAt: number } | null {
  const parsed: unknown = JSON.parse(json)
  const oauth =
    typeof parsed === 'object' && parsed !== null && 'claudeAiOauth' in parsed
      ? parsed.claudeAiOauth
      : null
  if (
    typeof oauth !== 'object' ||
    oauth === null ||
    !('refreshToken' in oauth) ||
    typeof oauth.refreshToken !== 'string' ||
    !('expiresAt' in oauth) ||
    typeof oauth.expiresAt !== 'number'
  ) {
    return null
  }
  return { refreshToken: oauth.refreshToken, expiresAt: oauth.expiresAt }
}
