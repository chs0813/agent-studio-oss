import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../shared/constants'
import { setSecretStore, _resetSecretStoreForTests } from '../../shared/secret-store'
import { N8nEngineConnection } from './n8n-engine-connection'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
  _resetSecretStoreForTests()
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-n8n-engine-connection-'))
  roots.push(root)
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (value) => Buffer.from(`sealed:${value.split('').toReversed().join('')}`),
    decryptString: (value) => value.toString().slice(7).split('').toReversed().join('')
  })
  let settings = getDefaultPersistedState(root).settings
  const store = {
    getSettings: () => settings,
    updateSettings: (input: Partial<typeof settings>) => {
      settings = { ...settings, ...input }
    }
  }
  const request = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    Response.json({
      data: String(url).includes('/tags')
        ? [{ id: new URL(String(url)).hostname, name: 'Agent Studio engine' }]
        : [],
      nextCursor: null
    })
  )
  return { root, store, request, connection: new N8nEngineConnection(store, root, request) }
}

describe('n8n engine connection owner', () => {
  it('resumes a legacy migration after settings failure without duplicating its admitted alias', async () => {
    const f = fixture()
    const first = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'a-key' })
    if (!first.settings) {
      throw new Error('missing fixture connection')
    }
    f.store.updateSettings({
      n8nEngine: {
        baseUrl: first.settings.baseUrl,
        connectionId: first.settings.connectionId
      }
    })
    rmSync(join(f.root, 'integrations/n8n-engine/identity-history.json'))
    const before = f.connection.status()
    vi.spyOn(f.store, 'updateSettings').mockImplementationOnce(() => {
      throw new Error('settings-write-failed')
    })
    await expect(
      f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'b-key' })
    ).rejects.toThrow('settings-write-failed')
    expect(f.connection.status()).toEqual(before)
    await f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'b-key' })
    await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'a-key' })
    expect(
      f.connection.nativeEngineIdentities().filter((id) => id === first.settings?.connectionId)
    ).toHaveLength(1)
  })

  it('cleans a rejected replacement credential without losing the original owner', async () => {
    const f = fixture()
    const before = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'key' })
    vi.spyOn(f.store, 'updateSettings').mockImplementationOnce(() => {
      throw new Error('settings-write-failed')
    })
    await expect(
      f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'replacement' })
    ).rejects.toThrow('settings-write-failed')
    expect(f.connection.status()).toEqual(before)
    await expect(f.connection.verifiedNativeEngineIdentities()).resolves.toContain(
      'n8n-tag:a.example'
    )
  })
  it('rejects a replacement database at the same URL before returning native identities', async () => {
    const f = fixture()
    await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'key' })
    f.request.mockResolvedValueOnce(
      Response.json({
        data: [{ id: 'replacement-database', name: 'Agent Studio engine' }],
        nextCursor: null
      })
    )
    await expect(f.connection.verifiedNativeEngineIdentities()).rejects.toThrow(
      'n8n_execution_engine_mismatch'
    )
  })

  it('preserves the working credential and settings if tag access is denied', async () => {
    const f = fixture()
    const before = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'key' })
    f.request.mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
    f.request.mockResolvedValueOnce(new Response('', { status: 403 }))
    await expect(
      f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'denied' })
    ).rejects.toThrow('n8n_engine_http_403')
    expect(f.connection.status()).toEqual(before)
    await expect(f.connection.verifiedNativeEngineIdentities()).resolves.toContain(
      'n8n-tag:a.example'
    )
  })

  it('keeps the native namespace after disconnect/reconnect and isolates another original database', async () => {
    const f = fixture()
    const first = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'key' })
    f.connection.disconnect()
    const second = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'key' })
    expect(second.settings?.connectionId).not.toBe(first.settings?.connectionId)
    expect(second.settings?.engineNamespace).toBe('n8n-tag:a.example')
    expect(second.settings?.engineNamespace).toBe(first.settings?.engineNamespace)
    expect(f.connection.nativeEngineIdentities()).toContain(first.settings?.connectionId)
    const restored = new N8nEngineConnection(f.store, f.root, f.request)
    expect(restored.nativeEngineIdentities()).toEqual(f.connection.nativeEngineIdentities())
    await f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'key' })
    expect(f.connection.nativeEngineIdentities()).toContain('n8n-tag:b.example')
    expect(f.connection.nativeEngineIdentities()).not.toContain(first.settings?.connectionId)
  })

  it('migrates only the actually selected legacy epoch on its original service', async () => {
    const f = fixture()
    const first = await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'a-key' })
    if (!first.settings) {
      throw new Error('missing fixture connection')
    }
    f.store.updateSettings({
      n8nEngine: { baseUrl: 'https://a.example', connectionId: first.settings.connectionId }
    })
    rmSync(join(f.root, 'integrations/n8n-engine/identity-history.json'))
    f.request.mockClear()
    await f.connection.connect({ baseUrl: 'https://b.example', apiKey: 'b-key' })
    const legacyProbe = f.request.mock.calls.find(([url]) =>
      String(url).startsWith('https://a.example/api/v1/tags')
    )
    expect(legacyProbe?.[1]?.headers).toEqual({ 'X-N8N-API-KEY': 'a-key' })
    expect(f.connection.nativeEngineIdentities()).not.toContain(first.settings?.connectionId)
    await f.connection.connect({ baseUrl: 'https://a.example', apiKey: 'a-key' })
    expect(f.connection.nativeEngineIdentities()).toContain(first.settings?.connectionId)
  })
  it('stores the key with the existing credential owner and restores the same connection without key disclosure', async () => {
    const f = fixture()
    const status = await f.connection.connect({
      baseUrl: 'https://engine.example/',
      apiKey: 'private-key'
    })
    expect(status.settings?.baseUrl).toBe('https://engine.example')
    expect(status.hasCredential).toBe(true)
    expect(JSON.stringify(f.store.getSettings())).not.toContain('private-key')
    expect(JSON.stringify(status)).not.toContain('private-key')
    const path = join(
      f.root,
      'integrations/n8n-engine',
      `${status.settings?.connectionId}.credential`
    )
    expect(readFileSync(path, 'utf8')).not.toContain('private-key')
    const restored = new N8nEngineConnection(f.store, f.root, f.request)
    expect(restored.status()).toEqual(status)
    await restored.client().listWorkflows()
    expect(f.request.mock.calls.at(-1)?.[1]?.headers).toEqual({ 'X-N8N-API-KEY': 'private-key' })
    expect(restored.disconnect().settings).toBeNull()
    expect(existsSync(path)).toBe(false)
  })

  it('preserves the working connection when the replacement URL or key fails the actual API probe', async () => {
    const f = fixture()
    const before = await f.connection.connect({
      baseUrl: 'https://original.example',
      apiKey: 'original-key'
    })
    f.request.mockResolvedValueOnce(new Response('', { status: 401 }))
    await expect(
      f.connection.connect({ baseUrl: 'https://replacement.example', apiKey: 'wrong-key' })
    ).rejects.toThrow('n8n_engine_http_401')
    expect(f.connection.status()).toEqual(before)
    await f.connection.client().listWorkflows()
    expect(String(f.request.mock.calls.at(-1)?.[0])).toContain('https://original.example/')
    expect(f.request.mock.calls.at(-1)?.[1]?.headers).toEqual({ 'X-N8N-API-KEY': 'original-key' })
  })
})
