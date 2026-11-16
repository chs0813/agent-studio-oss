import { describe, expect, it } from 'vitest'
import {
  allowsArtifactCloudAuthOverride,
  resolveArtifactCloudApiUrl
} from './artifact-cloud-config'

describe('resolveArtifactCloudApiUrl', () => {
  it('does not contact an artifact service until one is configured', () => {
    expect(() => resolveArtifactCloudApiUrl(undefined, {}, true)).toThrow(/not configured/)
  })

  it('accepts an independently configured HTTPS origin', () => {
    expect(
      resolveArtifactCloudApiUrl(undefined, {
        AGENT_STUDIO_ARTIFACTS_API_URL: 'https://artifacts.example.com'
      })
    ).toBe('https://artifacts.example.com')
  })

  it('allows loopback HTTP only in development', () => {
    expect(
      resolveArtifactCloudApiUrl(
        undefined,
        { ORCA_ARTIFACTS_API_URL: 'http://127.0.0.1:45961' },
        false
      )
    ).toBe('http://127.0.0.1:45961')
    expect(() => resolveArtifactCloudApiUrl('http://127.0.0.1:45961', {}, true)).toThrow(/HTTPS/)
  })

  it('rejects the inherited upstream service and non-origin URLs', () => {
    expect(() => resolveArtifactCloudApiUrl('https://share.onorca.dev', {}, false)).toThrow(
      /upstream Orca/
    )
    expect(() => resolveArtifactCloudApiUrl('https://share.onorca.dev/path', {}, false)).toThrow(
      /upstream Orca/
    )
    expect(() =>
      resolveArtifactCloudApiUrl('https://artifacts.example.com/path', {}, false)
    ).toThrow(/origin/)
  })

  it('allows auth token overrides only in non-production development builds', () => {
    expect(allowsArtifactCloudAuthOverride({}, false)).toBe(true)
    expect(allowsArtifactCloudAuthOverride({ NODE_ENV: 'production' }, false)).toBe(false)
    expect(allowsArtifactCloudAuthOverride({}, true)).toBe(false)
  })
})
