import type { Session } from 'electron'

import { googleAuthUserAgent, isGoogleAuthUrl, setUserAgentHeader } from './browser-google-auth-ua'

// Why: Electron's default UA includes "Electron/X.X.X" and the app name
// (e.g. "orca/1.2.3"), an impossible identity for sessions imported from Chrome.
// This focused revocation fix strips only those tokens; it does not attempt full Chrome
// impersonation, and Chromium's client-hint identity remains browser-owned.
export function cleanElectronUserAgent(ua: string): string {
  return (
    ua
      .replace(/\s+Electron\/\S+/, '')
      // Why: \S+ matches any non-whitespace token (e.g. "orca/1.3.8-rc.0")
      // including pre-release semver strings that [\d.]+ would miss.
      .replace(/(\)\s+)\S+\s+(Chrome\/)/, '$1$2')
  )
}

// Why: Chromium already publishes one internally consistent client-hint identity through both
// request headers and navigator.userAgentData. This handler only swaps the legacy UA header on
// Google's sign-in hosts back to the engine's stock UA, which those hints already describe; it
// never touches sec-ch-ua*, so no request can pair one identity's UA with another's hints.
export function setupGoogleAuthUserAgentOverride(sess: Session): void {
  sess.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
    const headers = details.requestHeaders
    if (isGoogleAuthUrl(details.url)) {
      setUserAgentHeader(headers, googleAuthUserAgent())
    }
    callback({ requestHeaders: headers })
  })
}
