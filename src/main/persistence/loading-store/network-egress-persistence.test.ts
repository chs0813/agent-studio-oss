import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveResourceProxySettings } from '../../../shared/network-egress'
import {
  _resetSecretStoreForTests,
  getSecretStore,
  hasSecretStore,
  setSecretStore,
  type SecretStore
} from '../../../shared/secret-store'

const encryption = vi.hoisted(() => ({ available: true }))
vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'orca-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))
const { Store } = await import('./store')
const stores: InstanceType<typeof Store>[] = []
const directories: string[] = []
const proxyUrl = 'http://fixture-user:fixture-password@127.0.0.1:4101'
const exit = { id: 'one', name: 'First exit', proxyUrl }
const resource = {
  kind: 'browser_profile' as const,
  executionHostId: 'local',
  resourceId: 'profile'
}
const binding = { ...resource, egressId: 'one' }
let previousSecretStore: SecretStore | null = null

beforeEach(() => {
  previousSecretStore = hasSecretStore() ? getSecretStore() : null
  setSecretStore({
    isEncryptionAvailable: () => encryption.available,
    encryptString: (value) => Buffer.from(`enc:${value}`),
    decryptString: (value) => {
      if (!encryption.available) {
        throw new Error('Fixture keychain unavailable')
      }
      return value.toString().slice(4)
    },
    describeProtectionGap: () => null
  })
})

function open(dataFile: string) {
  const store = new Store({ dataFile })
  stores.push(store)
  return store
}
function dataFile() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'network-egress-store-')))
  directories.push(directory)
  return join(directory, 'orca-data.json')
}
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.flush()
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
  encryption.available = true
  if (previousSecretStore) {
    setSecretStore(previousSecretStore)
  } else {
    _resetSecretStoreForTests()
  }
})

it('encrypts exit URLs through the original store and restores resource bindings', () => {
  const file = dataFile()
  const store = open(file)
  store.updateSettings({ networkEgresses: [exit], networkEgressBindings: [binding] })
  store.flush()
  const bytes = readFileSync(file, 'utf8')
  expect(bytes).not.toContain('fixture-user')
  expect(bytes).not.toContain('fixture-password')
  expect(bytes).not.toContain(proxyUrl)
  const restored = open(file).getSettings()
  expect(restored.networkEgresses).toEqual([exit])
  expect(restored.networkEgressBindings).toEqual([binding])
  expect(resolveResourceProxySettings(restored, resource).httpProxyUrl).toBe(proxyUrl)
})

it('preserves unconfirmed route reservations across store reload and refuses deleting either route', () => {
  const file = dataFile()
  const store = open(file)
  const second = { id: 'two', name: 'Second', proxyUrl: 'http://127.0.0.1:4102' }
  const transition = {
    ...binding,
    egressId: 'two',
    retainedEgressIds: ['one'],
    pendingRelease: true as const
  }
  store.updateSettings({ networkEgresses: [exit, second], networkEgressBindings: [transition] })
  store.flush()
  const restored = open(file)
  expect(restored.getSettings().networkEgressBindings).toEqual([transition])
  expect(() => restored.updateSettings({ networkEgresses: [second] })).toThrow()
  expect(() => restored.updateSettings({ networkEgresses: [exit] })).toThrow()
})

it('retains unreadable ciphertext and binding until the original secret owner can decrypt it', () => {
  const file = dataFile()
  const store = open(file)
  store.updateSettings({ networkEgresses: [exit], networkEgressBindings: [binding] })
  store.flush()
  const ciphertext = JSON.parse(readFileSync(file, 'utf8')).settings.networkEgresses[0].proxyUrl
  encryption.available = false
  const unavailable = open(file)
  const settings = unavailable.getSettings()
  const entries = settings.networkEgresses
  if (!entries) {
    throw new Error('Exit metadata was lost')
  }
  expect(entries).toEqual([{ ...exit, proxyUrl: '' }])
  expect(settings.networkEgressBindings).toEqual([binding])
  expect(() => resolveResourceProxySettings(settings, resource)).toThrow(
    'network_egress_unavailable'
  )
  unavailable.updateSettings({
    networkEgresses: entries.map((entry) => ({ ...entry, name: 'Renamed' }))
  })
  unavailable.flush()
  expect(JSON.parse(readFileSync(file, 'utf8')).settings.networkEgresses[0].proxyUrl).toBe(
    ciphertext
  )
  encryption.available = true
  const restored = open(file).getSettings()
  expect(restored.networkEgresses).toEqual([{ ...exit, name: 'Renamed' }])
  expect(restored.networkEgressBindings).toEqual([binding])
})

it('rejects removal of an allocated exit and refuses new empty proxy URLs atomically', () => {
  const store = open(dataFile())
  store.updateSettings({ networkEgresses: [exit], networkEgressBindings: [binding] })
  expect(() => store.updateSettings({ networkEgresses: [] })).toThrow()
  expect(store.getSettings().networkEgresses).toEqual([exit])
  expect(store.getSettings().networkEgressBindings).toEqual([binding])
  expect(() =>
    store.updateSettings({ networkEgresses: [exit, { ...exit, id: 'two', proxyUrl: '' }] })
  ).toThrow('network_egress_proxy_required')
  expect(store.getSettings().networkEgresses).toEqual([exit])
})
