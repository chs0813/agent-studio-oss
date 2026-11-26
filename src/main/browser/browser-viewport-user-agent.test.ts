import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    userAgentFallback:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.250 AgentStudioTest/1.0.0 Electron/43.7.0 Safari/537.36'
  }
}))

import { googleAuthUserAgent, googleAuthUserAgentMetadata } from './browser-google-auth-ua'
import { buildViewportUserAgentOverride } from './browser-viewport-user-agent'

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'

describe('buildViewportUserAgentOverride', () => {
  it("presents the stock UA with Chromium's own metadata on Google auth hosts regardless of the preset", () => {
    for (const mobile of [false, true]) {
      const override = buildViewportUserAgentOverride({
        url: 'https://accounts.google.com/v3/signin/identifier',
        mobile,
        baseUserAgent: CHROME_UA
      })
      expect(override.userAgent).toBe(googleAuthUserAgent())
      // Without metadata the CDP override would empty navigator.userAgentData.
      expect(override.userAgentMetadata).toEqual(googleAuthUserAgentMetadata())
    }
  })

  it('keeps the clean desktop UA off the auth hosts', () => {
    const override = buildViewportUserAgentOverride({
      url: 'https://myaccount.google.com/',
      mobile: false,
      baseUserAgent: CHROME_UA
    })
    expect(override.userAgent).toBe(CHROME_UA)
    expect(override.userAgentMetadata).toBeUndefined()
  })

  it('splices the real Chrome major into the mobile UA and its client hints', () => {
    const override = buildViewportUserAgentOverride({
      url: 'https://example.com/',
      mobile: true,
      baseUserAgent: CHROME_UA
    })
    expect(override.userAgent).toContain('iPhone')
    expect(override.userAgent).toContain('CriOS/134.0.0.0')
    expect(override.userAgentMetadata?.mobile).toBe(true)
    expect(override.userAgentMetadata?.platform).toBe('iOS')
    expect(override.userAgentMetadata?.brands).toContainEqual({
      brand: 'Google Chrome',
      version: '134'
    })
  })

  it('falls back to a known Chrome major when the base UA carries none', () => {
    const override = buildViewportUserAgentOverride({
      url: 'https://example.com/',
      mobile: true,
      baseUserAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'
    })
    expect(override.userAgent).toContain('CriOS/134.0.0.0')
  })

  it('treats an unparseable URL as a non-auth host', () => {
    const override = buildViewportUserAgentOverride({
      url: 'not a url',
      mobile: false,
      baseUserAgent: CHROME_UA
    })
    expect(override.userAgent).toBe(CHROME_UA)
  })
})
