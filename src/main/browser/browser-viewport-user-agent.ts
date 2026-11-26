// Why: a CDP Emulation.setUserAgentOverride outranks WebContents.setUserAgent for both
// navigator.userAgent and the outgoing request header, and it stands across every later
// navigation until explicitly cleared. So the viewport preset's UA is a third identity layer
// that must agree with the auth-host stock-UA switch, or applying a preset silently reintroduces
// the exact UA mismatch this scope exists to remove.

import {
  googleAuthUserAgent,
  googleAuthUserAgentMetadata,
  isGoogleAuthUrl,
  type GoogleAuthUserAgentMetadata
} from './browser-google-auth-ua'

export type ViewportUserAgentOverride = {
  userAgent: string
  userAgentMetadata?: Omit<GoogleAuthUserAgentMetadata, 'bitness' | 'wow64'> &
    Partial<Pick<GoogleAuthUserAgentMetadata, 'bitness' | 'wow64'>>
}

// Why: responsive sites UA-sniff; this is Chrome DevTools' default iPhone UA template with the real
// Chrome major spliced in so the userAgentMetadata brands below agree with it.
function buildMobileUserAgent(chromeMajor: string): string {
  return `Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/${chromeMajor}.0.0.0 Mobile/15E148 Safari/604.1`
}

function extractChromeMajor(ua: string): string {
  const match = ua.match(/Chrome\/(\d+)/)
  return match ? match[1] : '134'
}

export function buildViewportUserAgentOverride(args: {
  url: string
  mobile: boolean
  baseUserAgent: string
}): ViewportUserAgentOverride {
  if (isGoogleAuthUrl(args.url)) {
    // Why: match the header-level stock-UA switch, and carry Chromium's own metadata for it — an
    // override without userAgentMetadata empties navigator.userAgentData, which no browser does.
    const userAgent = googleAuthUserAgent()
    return { userAgent, userAgentMetadata: googleAuthUserAgentMetadata(userAgent) }
  }
  if (!args.mobile) {
    // Why: desktop presets republish the session's clean identity, or a preset would put the
    // Electron/app tokens back on the wire and a transplanted session gets revoked (STA-7147).
    return { userAgent: args.baseUserAgent }
  }
  const chromeMajor = extractChromeMajor(args.baseUserAgent)
  // Why: userAgentMetadata must accompany the mobile UA so client hints match, or bot-detection flags the desktop-hint leak.
  return {
    userAgent: buildMobileUserAgent(chromeMajor),
    userAgentMetadata: {
      brands: [
        { brand: 'Google Chrome', version: chromeMajor },
        { brand: 'Chromium', version: chromeMajor },
        { brand: 'Not/A)Brand', version: '24' }
      ],
      fullVersionList: [
        { brand: 'Google Chrome', version: `${chromeMajor}.0.0.0` },
        { brand: 'Chromium', version: `${chromeMajor}.0.0.0` },
        { brand: 'Not/A)Brand', version: '24.0.0.0' }
      ],
      fullVersion: `${chromeMajor}.0.0.0`,
      platform: 'iOS',
      platformVersion: '17.0',
      architecture: '',
      model: 'iPhone',
      mobile: true
    }
  }
}
