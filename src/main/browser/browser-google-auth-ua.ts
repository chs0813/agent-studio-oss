import { release } from 'node:os'

import { app } from 'electron'

// Why: Google binds a signed-in session to the browser identity that created it, and its sign-in
// risk check rejects ("This browser or app may not be secure") any identity that contradicts the
// engine underneath. A Firefox or cleaned-Chrome UA on a Chromium engine (navigator.vendor
// "Google Inc.", Chromium client hints, Chromium JS surface) is exactly such a contradiction —
// measured against live Google, both are refused while Electron's own stock UA passes
// (stablyai/orca#36519, t3code-panes#15). So the sign-in hosts get the engine's honest identity.
// Scope is deliberately the auth hosts only: post-auth app surfaces (mail.google.com,
// myaccount.google.com, drive, …) keep the profile's cleaned identity, which LinkedIn/x.com-style
// session checks need (STA-7147).

// Why: exact hostname match — subdomains such as myaccount.google.com are post-auth
// app surfaces, not the sign-in flow, and must retain the profile's real identity.
const GOOGLE_AUTH_HOSTS = new Set(['accounts.google.com', 'accounts.youtube.com'])

export function isGoogleAuthUrl(rawUrl: string): boolean {
  try {
    return GOOGLE_AUTH_HOSTS.has(new URL(rawUrl).hostname.toLowerCase())
  } catch {
    return false
  }
}

// Why: app.userAgentFallback is the UA Chromium itself built for this Electron, tokens included;
// nothing in main overrides it, so it is the one identity every engine surface already agrees with.
export function googleAuthUserAgent(): string {
  return app.userAgentFallback
}

export type GoogleAuthUserAgentBrand = { brand: string; version: string }

export type GoogleAuthUserAgentMetadata = {
  brands: GoogleAuthUserAgentBrand[]
  fullVersionList: GoogleAuthUserAgentBrand[]
  fullVersion: string
  platform: string
  platformVersion: string
  architecture: string
  model: string
  mobile: boolean
  bitness: string
  wow64: boolean
}

// Chromium's GREASE inputs (components/embedder_support/user_agent_utils.cc).
const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_']
const GREASE_VERSIONS = ['8', '99', '24']

function platformMetadata(): Pick<GoogleAuthUserAgentMetadata, 'platform' | 'platformVersion'> {
  if (process.platform === 'darwin') {
    // Chromium reports macOS as major.minor.bugfix.
    const systemVersion =
      (process as NodeJS.Process & { getSystemVersion?: () => string }).getSystemVersion?.() ?? ''
    const parts = systemVersion.split('.').filter(Boolean)
    while (parts.length < 3) {
      parts.push('0')
    }
    return { platform: 'macOS', platformVersion: parts.slice(0, 3).join('.') }
  }
  if (process.platform === 'win32') {
    return { platform: 'Windows', platformVersion: '10.0.0' }
  }
  return { platform: 'Linux', platformVersion: release().split('-')[0] }
}

// Why: a CDP Emulation.setUserAgentOverride without userAgentMetadata empties
// navigator.userAgentData (brands=[]) — no real Chromium looks like that. The mail.google.com →
// accounts.google.com redirect must go through CDP (setUserAgent would abort it), so the override
// carries the exact metadata Chromium publishes for the stock UA: its brand list (Chromium plus
// one GREASE brand, seeded by the major version) and the host's platform fields.
export function googleAuthUserAgentMetadata(
  userAgent = googleAuthUserAgent()
): GoogleAuthUserAgentMetadata {
  const fullVersion = userAgent.match(/Chrome\/([\d.]+)/)?.[1] ?? '0.0.0.0'
  const major = fullVersion.split('.')[0]
  const seed = Number(major)
  const greaseBrand = `Not${GREASE_CHARS[seed % 11]}A${GREASE_CHARS[(seed + 1) % 11]}Brand`
  const greaseVersion = GREASE_VERSIONS[seed % 3]
  const order = (grease: GoogleAuthUserAgentBrand, chromium: GoogleAuthUserAgentBrand) =>
    seed % 2 === 0 ? [grease, chromium] : [chromium, grease]
  return {
    brands: order(
      { brand: greaseBrand, version: greaseVersion },
      { brand: 'Chromium', version: major }
    ),
    fullVersionList: order(
      { brand: greaseBrand, version: `${greaseVersion}.0.0.0` },
      { brand: 'Chromium', version: fullVersion }
    ),
    fullVersion,
    ...platformMetadata(),
    architecture: process.arch === 'arm64' || process.arch === 'arm' ? 'arm' : 'x86',
    model: '',
    mobile: false,
    bitness: process.arch === 'ia32' || process.arch === 'arm' ? '32' : '64',
    wow64: false
  }
}

// Why: the user-agent request header may already carry a base identity under a
// different case; overwrite the existing key rather than adding a duplicate.
export function setUserAgentHeader(headers: Record<string, string>, value: string): void {
  const existing = Object.keys(headers).find((key) => key.toLowerCase() === 'user-agent')
  headers[existing ?? 'User-Agent'] = value
}
