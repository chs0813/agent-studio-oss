import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_FORCE_FILE_STORAGE_ENV,
  AntigravityAccountStore,
  antigravityAcpLaunchEnv
} from './antigravity-account-store'

let dir: string
let store: AntigravityAccountStore
const home = (): string => join(dir, 'home')
const active = (): Promise<string> => readFile(join(home(), 'acp_token.json'), 'utf8')

async function login(name: string): Promise<string> {
  const file = join(dir, `${name}.json`)
  await writeFile(file, JSON.stringify({ token: name }))
  return file
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agy-accounts-'))
  store = new AntigravityAccountStore(join(dir, 'store'), home())
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('AntigravityAccountStore', () => {
  it('keeps the keychain until an account is saved, then the first one is active', async () => {
    expect(antigravityAcpLaunchEnv(store, {})).toEqual({})
    await store.add(await login('a'), 'a@example.com')
    await store.add(await login('b'), 'b@example.com')
    expect((await store.list()).map((account) => [account.email, account.active])).toEqual([
      ['a@example.com', true],
      ['b@example.com', false]
    ])
    expect(JSON.parse(await active())).toEqual({ token: 'a' })
    expect(antigravityAcpLaunchEnv(store, {})).toEqual({
      [ANTIGRAVITY_FORCE_FILE_STORAGE_ENV]: '1'
    })
    expect((await stat(join(home(), 'acp_token.json'))).mode & 0o777).toBe(0o600)
  })

  it('switching keeps the outgoing login as the server refreshed it', async () => {
    const a = await store.add(await login('a'), 'a@example.com')
    const b = await store.add(await login('b'), 'b@example.com')
    await writeFile(join(home(), 'acp_token.json'), JSON.stringify({ token: 'a-refreshed' }))
    await store.activate(b)
    expect(JSON.parse(await active())).toEqual({ token: 'b' })
    await store.activate(a)
    expect(JSON.parse(await active())).toEqual({ token: 'a-refreshed' })
  })

  it('signing in the same email again replaces its login instead of adding a row', async () => {
    await store.add(await login('a'), 'a@example.com')
    await store.add(await login('a2'), 'a@example.com')
    expect(await store.list()).toHaveLength(1)
    expect(JSON.parse(await active())).toEqual({ token: 'a2' })
  })

  it('removing the active account moves to the next, and the last returns to the keychain', async () => {
    const a = await store.add(await login('a'), 'a@example.com')
    const b = await store.add(await login('b'), 'b@example.com')
    await store.remove(a)
    expect(JSON.parse(await active())).toEqual({ token: 'b' })
    await store.remove(b)
    expect(await store.list()).toEqual([])
    expect(store.usesFileStorage()).toBe(false)
    await expect(active()).rejects.toThrow()
  })

  it('refuses an unknown account', async () => {
    await expect(store.activate('missing')).rejects.toThrow('antigravity_account_not_found')
  })
})
