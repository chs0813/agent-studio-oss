import { describe, expect, it } from 'vitest'
import { shouldUseOfficialUpstreamReleaseFeed } from './studio-update-feed-policy'

describe('shouldUseOfficialUpstreamReleaseFeed', () => {
  it('fails closed regardless of inherited Studio-mode environment flags', () => {
    expect(shouldUseOfficialUpstreamReleaseFeed()).toBe(false)
  })
})
