import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkBuddyAccount } from './workbuddy-account'

const cipher = {
  available: () => true,
  encrypt: (plaintext: string) => Buffer.from(`enc:${plaintext}`),
  decrypt: (ciphertext: Buffer) => ciphertext.toString().replace(/^enc:/, '')
}
const DAY = 24 * 60 * 60_000

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

describe('WorkBuddyAccount', () => {
  let dir: string
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wb-account-'))
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    rmSync(dir, { recursive: true, force: true })
  })

  async function signedIn(expiresInSeconds: number): Promise<WorkBuddyAccount> {
    const opened: string[] = []
    const account = new WorkBuddyAccount(dir, cipher, async (url) => {
      opened.push(url)
    })
    fetchMock
      .mockResolvedValueOnce(
        reply({
          code: 0,
          data: { state: 's1', authUrl: 'https://www.workbuddy.ai/login?state=s1' }
        })
      )
      .mockResolvedValueOnce(reply({ code: 11217, msg: 'login ing...' }))
      .mockResolvedValueOnce(
        reply({
          code: 0,
          data: { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: expiresInSeconds }
        })
      )
      .mockResolvedValueOnce(reply({ code: 0, data: { uid: 'user-1', nickname: 'Cui' } }))
    const signing = account.signIn()
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(signing).resolves.toMatchObject({ state: 'signed_in', uid: 'user-1' })
    expect(opened).toEqual(['https://www.workbuddy.ai/login?state=s1'])
    return account
  }

  it('signs in through the browser and keeps the login encrypted on disk', async () => {
    const account = await signedIn(365 * 24 * 3600)
    const stored = readFileSync(join(dir, 'workbuddy-account.json'), 'utf8')
    expect(stored).not.toContain('access-1')
    await expect(account.accessToken()).resolves.toBe('access-1')
    const reloaded = new WorkBuddyAccount(dir, cipher, async () => {})
    expect(reloaded.status()).toMatchObject({ state: 'signed_in', nickname: 'Cui' })
    await expect(reloaded.accessToken()).resolves.toBe('access-1')
  })

  it('refreshes a token close to expiry once, keeping the refresh token when none is returned', async () => {
    const account = await signedIn(3600)
    fetchMock.mockResolvedValueOnce(
      reply({ code: 0, data: { accessToken: 'access-2', expiresIn: 30 * 24 * 3600 } })
    )
    const [first, second] = await Promise.all([account.accessToken(), account.accessToken()])
    expect([first, second]).toEqual(['access-2', 'access-2'])
    const refresh = fetchMock.mock.calls.at(-1)
    expect(String(refresh?.[0])).toContain('/v2/plugin/auth/token/refresh')
    expect(refresh?.[1]?.headers).toMatchObject({
      'X-Refresh-Token': 'refresh-1',
      'X-User-Id': 'user-1'
    })
    expect(fetchMock).toHaveBeenCalledTimes(5)
    const status = account.status()
    expect(status.state === 'signed_in' && status.expiresAt > Date.now() + DAY).toBe(true)
  })

  it('drops a login WorkBuddy rejects and reports it as expired', async () => {
    const account = await signedIn(60)
    fetchMock.mockResolvedValueOnce(reply({ code: 401 }, 401))
    await expect(account.accessToken()).resolves.toBeNull()
    expect(account.status()).toEqual({ state: 'expired' })
  })

  it('keeps a still-valid login through a transient refresh failure', async () => {
    const account = await signedIn(3600)
    fetchMock.mockRejectedValueOnce(new Error('network'))
    await expect(account.accessToken()).resolves.toBe('access-1')
  })

  it('signs out by deleting the stored login', async () => {
    const account = await signedIn(365 * 24 * 3600)
    account.signOut()
    expect(account.status()).toEqual({ state: 'signed_out' })
    await expect(account.accessToken()).resolves.toBeNull()
  })
})
