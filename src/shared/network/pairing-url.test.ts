import { describe, expect, it } from 'vitest'
import { PAIRING_INPUT_MAX_CHARACTERS } from '../mobile-pairing-protocol-limits'
import { extractPairingCodeFromUrl } from './pairing-url'

describe('pairing code URL extraction', () => {
  it.each(['agent-studio', 'orca', 'AGENT-STUDIO', 'ORCA'])(
    'accepts the exact route for %s',
    (scheme) => {
      expect(extractPairingCodeFromUrl(` ${scheme}://PAIR/?code=query#fragment `)).toBe('query')
      expect(extractPairingCodeFromUrl(`${scheme}://pair#fragment`)).toBe('fragment')
    }
  )

  it.each([
    'https://pair?code=payload',
    'agent-studio://pairing?code=payload',
    'agent-studio://pair/extra?code=payload',
    'agent-studio://user@pair?code=payload',
    'agent-studio://pair:80?code=payload',
    'agent-studio://pair'
  ])('rejects unsupported route %s', (url) => {
    expect(extractPairingCodeFromUrl(url)).toBeNull()
  })

  it('bounds raw input and does not read query text inside a fragment', () => {
    expect(
      extractPairingCodeFromUrl(
        `agent-studio://pair?code=${'a'.repeat(PAIRING_INPUT_MAX_CHARACTERS)}`
      )
    ).toBeNull()
    expect(extractPairingCodeFromUrl('agent-studio://pair#fragment?code=other')).toBe(
      'fragment?code=other'
    )
  })
})
