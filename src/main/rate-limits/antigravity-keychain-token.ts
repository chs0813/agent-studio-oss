import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const KEYRING_SERVICE = 'gemini'
// Why: only the CLI's own item trusts /usr/bin/security; the ACP item would raise a macOS prompt.
const KEYRING_ACCOUNT = 'antigravity'
const KEYRING_PREFIX = 'go-keyring-base64:'
const READ_TIMEOUT_MS = 5_000
const REFRESH_TIMEOUT_MS = 45_000
const REFRESH_COOLDOWN_MS = 10 * 60_000

export type AntigravityKeychainDeps = {
  platform: NodeJS.Platform
  run: (program: string, args: string[], timeoutMs: number) => Promise<string>
  cliPath: () => string | null
  now: () => number
}

function runFile(program: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    )
  })
}

export function antigravityCliPath(): string | null {
  const candidates = [
    path.join(homedir(), '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy'
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

const defaultDeps: AntigravityKeychainDeps = {
  platform: process.platform,
  run: runFile,
  cliPath: antigravityCliPath,
  now: Date.now
}

/** The keyring value as JSON text; go-keyring stores it base64 encoded behind a prefix. */
export function decodeAntigravityKeyringValue(value: string): string {
  const trimmed = value.trim()
  return trimmed.startsWith(KEYRING_PREFIX)
    ? Buffer.from(trimmed.slice(KEYRING_PREFIX.length), 'base64').toString('utf-8')
    : trimmed
}

let lastRefreshAt = 0

/** For tests: forget the refresh cooldown. */
export function resetAntigravityKeychainRefresh(): void {
  lastRefreshAt = 0
}

/**
 * The Antigravity CLI sign-in from the macOS keychain, as JSON text, or null when there is none.
 * Never logged: it holds the OAuth token.
 */
export async function readAntigravityKeychainToken(
  deps: AntigravityKeychainDeps = defaultDeps
): Promise<string | null> {
  if (deps.platform !== 'darwin') {
    return null
  }
  try {
    const value = await deps.run(
      '/usr/bin/security',
      ['find-generic-password', '-s', KEYRING_SERVICE, '-a', KEYRING_ACCOUNT, '-w'],
      READ_TIMEOUT_MS
    )
    return value.trim() ? decodeAntigravityKeyringValue(value) : null
  } catch {
    return null
  }
}

/**
 * Asks the Antigravity CLI to renew its expired sign-in. Listing models makes the CLI load the
 * keyring token, refresh it with its own OAuth client and write it back. At most once per
 * cooldown so a signed-out CLI is not spawned on every poll. Resolves true when it ran cleanly.
 */
export async function refreshAntigravityKeychainToken(
  deps: AntigravityKeychainDeps = defaultDeps
): Promise<boolean> {
  if (deps.platform !== 'darwin' || deps.now() - lastRefreshAt < REFRESH_COOLDOWN_MS) {
    return false
  }
  const cli = deps.cliPath()
  if (!cli) {
    return false
  }
  lastRefreshAt = deps.now()
  try {
    await deps.run(cli, ['models'], REFRESH_TIMEOUT_MS)
    return true
  } catch {
    return false
  }
}
