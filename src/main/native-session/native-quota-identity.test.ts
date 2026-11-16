import { expect, it } from 'vitest'
import { nativeQuotaIdentity, sameNativeQuotaIdentity } from './native-quota-identity'

it('shares a quota scope only for the same system and actual credential', () => {
  const first = nativeQuotaIdentity('claude', 'test-credential-a')
  expect(sameNativeQuotaIdentity(first, nativeQuotaIdentity('claude', 'test-credential-a'))).toBe(
    true
  )
  expect(sameNativeQuotaIdentity(first, nativeQuotaIdentity('codex', 'test-credential-a'))).toBe(
    false
  )
  expect(sameNativeQuotaIdentity(first, nativeQuotaIdentity('claude', 'test-credential-b'))).toBe(
    false
  )
  expect(sameNativeQuotaIdentity(null, null)).toBe(false)
  expect(nativeQuotaIdentity('claude', '')).toBeNull()
  expect(JSON.stringify(first)).not.toContain('test-credential-a')
})
