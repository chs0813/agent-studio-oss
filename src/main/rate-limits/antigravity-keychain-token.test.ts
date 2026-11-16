import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodeAntigravityKeyringValue,
  readAntigravityKeychainToken,
  refreshAntigravityKeychainToken,
  resetAntigravityKeychainRefresh,
  type AntigravityKeychainDeps
} from './antigravity-keychain-token'

const signIn = JSON.stringify({
  token: { access_token: 'ya29.test', expiry: '2026-11-14T20:00:00Z' }
})

function deps(overrides: Partial<AntigravityKeychainDeps> = {}): AntigravityKeychainDeps {
  return {
    platform: 'darwin',
    run: vi.fn().mockResolvedValue(''),
    cliPath: () => '/Users/test/.local/bin/agy',
    now: () => 1_000_000_000,
    ...overrides
  }
}

describe('Antigravity keychain sign-in', () => {
  beforeEach(() => resetAntigravityKeychainRefresh())

  it('decodes the go-keyring base64 value', () => {
    const encoded = `go-keyring-base64:${Buffer.from(signIn).toString('base64')}\n`
    expect(decodeAntigravityKeyringValue(encoded)).toBe(signIn)
    expect(decodeAntigravityKeyringValue(` ${signIn} `)).toBe(signIn)
  })

  it('reads only the CLI item, which does not raise a keychain prompt', async () => {
    const run = vi
      .fn()
      .mockResolvedValue(`go-keyring-base64:${Buffer.from(signIn).toString('base64')}`)
    await expect(readAntigravityKeychainToken(deps({ run }))).resolves.toBe(signIn)
    expect(run).toHaveBeenCalledWith(
      '/usr/bin/security',
      ['find-generic-password', '-s', 'gemini', '-a', 'antigravity', '-w'],
      5_000
    )
  })

  it('returns null when the item is missing or the platform has no keychain', async () => {
    const run = vi.fn().mockRejectedValue(new Error('not found'))
    await expect(readAntigravityKeychainToken(deps({ run }))).resolves.toBeNull()
    await expect(readAntigravityKeychainToken(deps({ platform: 'linux' }))).resolves.toBeNull()
  })

  it('renews through the CLI at most once per cooldown', async () => {
    let now = 1_000_000_000
    const run = vi.fn().mockResolvedValue('gemini-4\n')
    const current = deps({ run, now: () => now })
    await expect(refreshAntigravityKeychainToken(current)).resolves.toBe(true)
    expect(run).toHaveBeenCalledWith('/Users/test/.local/bin/agy', ['models'], 45_000)
    await expect(refreshAntigravityKeychainToken(current)).resolves.toBe(false)
    now += 10 * 60_000
    await expect(refreshAntigravityKeychainToken(current)).resolves.toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does not renew without the CLI', async () => {
    const run = vi.fn()
    await expect(refreshAntigravityKeychainToken(deps({ run, cliPath: () => null }))).resolves.toBe(
      false
    )
    expect(run).not.toHaveBeenCalled()
  })
})
