import { describe, expect, it, vi } from 'vitest'

const { STOCK_UA } = vi.hoisted(() => ({
  STOCK_UA:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.250 AgentStudioTest/1.0.0 Electron/43.7.0 Safari/537.36'
}))

vi.mock('electron', () => ({ app: { userAgentFallback: STOCK_UA } }))

import {
  googleAuthUserAgent,
  googleAuthUserAgentMetadata,
  isGoogleAuthUrl,
  setUserAgentHeader
} from './browser-google-auth-ua'

describe('isGoogleAuthUrl', () => {
  it('matches the Google/YouTube sign-in hosts exactly', () => {
    expect(isGoogleAuthUrl('https://accounts.google.com/')).toBe(true)
    expect(isGoogleAuthUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true)
    expect(isGoogleAuthUrl('https://accounts.youtube.com/signin')).toBe(true)
    expect(isGoogleAuthUrl('https://ACCOUNTS.GOOGLE.COM/')).toBe(true)
  })

  it('does not match post-auth app subdomains or lookalikes', () => {
    expect(isGoogleAuthUrl('https://myaccount.google.com/')).toBe(false)
    expect(isGoogleAuthUrl('https://mail.google.com/')).toBe(false)
    expect(isGoogleAuthUrl('https://accounts.google.com.evil.test/')).toBe(false)
    expect(isGoogleAuthUrl('https://google.com/')).toBe(false)
    expect(isGoogleAuthUrl('not a url')).toBe(false)
  })
})

describe('googleAuthUserAgent', () => {
  it("presents Electron's own stock UA, tokens included", () => {
    expect(googleAuthUserAgent()).toBe(STOCK_UA)
  })
})

describe('googleAuthUserAgentMetadata', () => {
  it("reproduces Chromium's GREASE brand list for the UA's major version", () => {
    // Chromium 150 publishes exactly this (observed on Electron 43.7.0).
    const metadata = googleAuthUserAgentMetadata()
    expect(metadata.brands).toEqual([
      { brand: 'Not;A=Brand', version: '8' },
      { brand: 'Chromium', version: '150' }
    ])
    expect(metadata.fullVersionList).toEqual([
      { brand: 'Not;A=Brand', version: '8.0.0.0' },
      { brand: 'Chromium', version: '150.0.7871.250' }
    ])
    expect(metadata.fullVersion).toBe('150.0.7871.250')
    expect(metadata.mobile).toBe(false)
    expect(metadata.model).toBe('')
  })

  it('moves the GREASE brand with the seed', () => {
    const metadata = googleAuthUserAgentMetadata(
      'Mozilla/5.0 (X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.1.2 Safari/537.36'
    )
    expect(metadata.brands).toEqual([
      { brand: 'Chromium', version: '151' },
      { brand: 'Not=A?Brand', version: '99' }
    ])
  })
})

describe('setUserAgentHeader', () => {
  it('overwrites an existing user-agent header in place, preserving its casing', () => {
    const headers: Record<string, string> = { 'user-agent': 'old' }
    setUserAgentHeader(headers, 'new')
    expect(headers['user-agent']).toBe('new')
    expect(Object.keys(headers)).toEqual(['user-agent'])
  })

  it('adds a canonical header when none exists', () => {
    const headers: Record<string, string> = {}
    setUserAgentHeader(headers, 'new')
    expect(headers['User-Agent']).toBe('new')
  })
})
