import { beforeEach, expect, it, vi } from 'vitest'
import { readClaudeOAuthCredentials } from '../rate-limits/claude-oauth-credentials'
import { readClaudeQuotaIdentity } from './claude-quota-identity'
import { nativeQuotaIdentity } from './native-quota-identity'

vi.mock('../rate-limits/claude-oauth-credentials', () => ({ readClaudeOAuthCredentials: vi.fn() }))
beforeEach(() => {
  vi.mocked(readClaudeOAuthCredentials).mockReset()
})

it('uses an explicit launch token without reading another signed-in account', async () => {
  expect(await readClaudeQuotaIdentity({ CLAUDE_CODE_OAUTH_TOKEN: 'test-token' })).toEqual(
    nativeQuotaIdentity('claude', 'test-token')
  )
  expect(readClaudeOAuthCredentials).not.toHaveBeenCalled()
})

it('reads credentials from the exact native config directory', async () => {
  vi.mocked(readClaudeOAuthCredentials).mockResolvedValue({
    token: 'native-test-token',
    source: 'credentials-file',
    hasRefreshableCredentials: true
  })
  expect(await readClaudeQuotaIdentity({ CLAUDE_CONFIG_DIR: '/test/profile' })).toEqual(
    nativeQuotaIdentity('claude', 'native-test-token')
  )
  expect(readClaudeOAuthCredentials).toHaveBeenCalledWith({
    credentialsFileConfigDir: '/test/profile',
    keychainConfigDir: '/test/profile'
  })
})

it('keeps identity unknown when the native credential reader fails', async () => {
  vi.mocked(readClaudeOAuthCredentials).mockRejectedValue(new Error('unavailable'))
  expect(await readClaudeQuotaIdentity({})).toBeNull()
})

it('keeps the same quota owner across token refreshes, but separates accounts and organizations', async () => {
  const read = vi.mocked(readClaudeOAuthCredentials)
  const credentials = {
    source: 'credentials-file' as const,
    hasRefreshableCredentials: true,
    accountIdentity: { accountUuid: 'account-a', organizationUuid: 'org-a' }
  }
  read.mockResolvedValueOnce({ ...credentials, token: 'old-token' })
  const first = await readClaudeQuotaIdentity({})
  read.mockResolvedValueOnce({ ...credentials, token: 'new-token' })
  expect(await readClaudeQuotaIdentity({})).toEqual(first)
  read.mockResolvedValueOnce({
    ...credentials,
    token: 'other-token',
    accountIdentity: { accountUuid: 'account-b', organizationUuid: 'org-a' }
  })
  expect(await readClaudeQuotaIdentity({})).not.toEqual(first)
  read.mockResolvedValueOnce({
    ...credentials,
    token: 'other-token',
    accountIdentity: { accountUuid: 'account-a', organizationUuid: 'org-b' }
  })
  expect(await readClaudeQuotaIdentity({})).not.toEqual(first)
})
