import { beforeEach, describe, expect, it, vi } from 'vitest'

const { readFileMock, keychainMock, refreshMock, netFetchMock, cliMock } = vi.hoisted(() => ({
  cliMock: vi.fn(),
  readFileMock: vi.fn(),
  keychainMock: vi.fn(),
  refreshMock: vi.fn(),
  netFetchMock: vi.fn()
}))

vi.mock('node:fs/promises', () => ({ readFile: readFileMock }))
vi.mock('electron', () => ({ net: { fetch: netFetchMock } }))
vi.mock('./antigravity-cli-quota', () => ({ fetchAntigravityCliQuota: cliMock }))
vi.mock('./antigravity-keychain-token', () => ({
  readAntigravityKeychainToken: keychainMock,
  refreshAntigravityKeychainToken: refreshMock
}))

import { fetchAntigravityQuota, fetchAntigravityRateLimits } from './antigravity-quota-fetcher'

const NOW = new Date('2026-11-14T12:00:00.000Z')
const signIn = (accessToken: string, expiry: string) =>
  JSON.stringify({ token: { access_token: accessToken, expiry } })
const models = {
  models: {
    'gemini-4-argon': {
      quotaInfo: { remainingFraction: 0.75, resetTime: '2026-11-14T15:00:00Z' }
    },
    'partner-model': {
      quotaInfo: { remainingFraction: 0.5, resetTime: '2026-11-20T00:00:00Z' }
    }
  }
}

function authorization(): string | undefined {
  const init = netFetchMock.mock.calls[0]?.[1]
  return init?.headers?.Authorization
}

describe('fetchAntigravityQuota', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    readFileMock
      .mockReset()
      .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
    keychainMock.mockReset().mockResolvedValue(null)
    refreshMock.mockReset().mockResolvedValue(false)
    cliMock.mockReset().mockResolvedValue(null)
    netFetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify(models)))
  })

  it('reads the sign-in from the keychain now that the old token file is gone', async () => {
    keychainMock.mockResolvedValue(signIn('keychain-token', '2026-11-14T13:00:00Z'))
    const result = await fetchAntigravityQuota()
    expect(result?.status).toBe('ok')
    expect(result?.session?.usedPercent).toBe(25)
    expect(result?.weekly?.usedPercent).toBe(50)
    expect(authorization()).toBe('Bearer keychain-token')
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('renews an expired keychain sign-in through the CLI and uses the new token', async () => {
    keychainMock
      .mockResolvedValueOnce(signIn('old-token', '2026-11-14T02:00:00Z'))
      .mockResolvedValueOnce(signIn('new-token', '2026-11-14T13:00:00Z'))
    refreshMock.mockResolvedValue(true)
    const result = await fetchAntigravityQuota()
    expect(result?.status).toBe('ok')
    expect(authorization()).toBe('Bearer new-token')
  })

  it('reports an expired sign-in when the CLI cannot renew it', async () => {
    keychainMock.mockResolvedValue(signIn('old-token', '2026-11-14T02:00:00Z'))
    const result = await fetchAntigravityQuota()
    expect(result?.status).toBe('unavailable')
    expect(result?.error).toContain('expired')
    expect(netFetchMock).not.toHaveBeenCalled()
  })

  it('still reads the legacy token file', async () => {
    readFileMock.mockResolvedValue(signIn('file-token', '2026-11-14T13:00:00Z'))
    const result = await fetchAntigravityQuota()
    expect(result?.status).toBe('ok')
    expect(authorization()).toBe('Bearer file-token')
  })

  it('returns null when Antigravity was never signed in', async () => {
    await expect(fetchAntigravityQuota()).resolves.toBeNull()
  })

  it('says the sign-in is unreadable instead of throwing on bad JSON', async () => {
    keychainMock.mockResolvedValue('not json')
    const result = await fetchAntigravityQuota()
    expect(result?.error).toBe('Antigravity sign-in could not be read')
  })
})

describe('fetchAntigravityRateLimits', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    readFileMock.mockReset().mockRejectedValue(new Error('missing'))
    keychainMock.mockReset().mockResolvedValue(signIn('keychain-token', '2026-11-14T13:00:00Z'))
    refreshMock.mockReset().mockResolvedValue(false)
    cliMock.mockReset().mockResolvedValue(null)
    netFetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify(models)))
  })

  it("uses the CLI's own /quota and skips the stored sign-in", async () => {
    const cli = { provider: 'antigravity', status: 'ok', session: null, weekly: null }
    cliMock.mockResolvedValue(cli)
    await expect(fetchAntigravityRateLimits(true)).resolves.toBe(cli)
    expect(keychainMock).not.toHaveBeenCalled()
  })

  it('falls back to the stored sign-in only with the opt-in', async () => {
    const result = await fetchAntigravityRateLimits(true)
    expect(result.provider).toBe('antigravity')
    expect(result.status).toBe('ok')
    const withoutOptIn = await fetchAntigravityRateLimits(false)
    expect(withoutOptIn.status).toBe('unavailable')
    expect(keychainMock).toHaveBeenCalledTimes(1)
  })
})
